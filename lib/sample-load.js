// Adds the made-up sample data (see sample-data.js) in one transaction, as the admin in session s.
// Used by the admin "Sample data" button and by the deploy step that fills an empty site (scripts/seed-sample.js).
import { randomBytes } from 'node:crypto';
import { SAMPLE_DOMAIN, SAMPLE_TRIMESTER, SAMPLE_COURSES, samplePeople, sampleLinks, makePassword } from './sample-data.js';
import { asAdminServer } from './db.js';

export async function sampleStatus(q) {
  const [r] = await q(`select (select count(*) from profiles where email like $1)::int as people,
                              (select count(*) from courses where trimester = $2)::int as courses`, ['%@' + SAMPLE_DOMAIN, SAMPLE_TRIMESTER]);
  return r;
}

export async function loadSampleData(s) {
  const { tutors, students } = samplePeople();
  const people = [...tutors, ...students].map(p => ({ ...p, password: makePassword(n => randomBytes(n)) }));
  const day = 864e5, now = Date.now();
  const at = (days, hour = 13) => { const d = new Date(now + days * day); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
  const counts = await asAdminServer(s, async q => {
    // 1. Accounts (the database makes the password hashes itself)
    for (const p of people) {
      const [r] = await q('select * from private.admin_create_account($1,$2,$3::public.user_role,$4,$5)', [p.name, p.email, p.role === 'tutor' ? 'instructor' : 'student', p.student_number ?? null, p.password]);
      if (r.status !== 'added') throw new Error(`Couldn’t add ${p.email}: ${r.message}`);
    }
    const ids = Object.fromEntries((await q('select id, email from profiles where email like $1', ['%@' + SAMPLE_DOMAIN])).map(r => [r.email, r.id]));
    // 2. Everything else is added as the admin, so the database's normal rules apply
    await q('set local role eduflex_app');
    const tutorIds = tutors.map(t => ids[t.email]), studentIds = students.map(t => ids[t.email]);
    const { tutorsOf, coursesOf } = sampleLinks(tutorIds.length, studentIds.length);
    const n = { tutorials: 0, assignments: 0, quizzes: 0, links: 0 };
    const courseIds = [], work = [];
    for (const [ci, c] of SAMPLE_COURSES.entries()) {
      const lead = tutorIds[tutorsOf[ci][0]];
      const [course] = await q('insert into courses (code, name, trimester, description, created_by) values ($1,$2,$3,$4,$5) returning id', [c.code, c.name, SAMPLE_TRIMESTER, c.about, s.user_id]);
      courseIds.push(course.id);
      for (const ti of tutorsOf[ci]) await q('insert into course_instructors (course_id, instructor_id, assigned_by) values ($1,$2,$3)', [course.id, tutorIds[ti], s.user_id]);
      // Files and links: the weekly class link, tutorial link, a reading, and one lecture link per week
      const cc = c.code.toLowerCase();
      const links = [
        [`Online class link (${c.code})`, `Join the weekly live class here. This is a sample link for demos.`, `https://meet.example.com/${cc}-class`],
        [`Tutorial link (${c.code})`, `Open this link to join the weekly tutorial session. This is a sample link for demos.`, `https://meet.example.com/${cc}-tutorial`],
        [`Reading: ${c.name}`, `A good starting point for this unit.`, c.read],
        ...c.tut.map(([topic, summary], w) => [`Lecture ${w + 1}: ${topic}`, `Week ${w + 1} lecture recording and slides. ${summary} This is a sample link for demos.`, `https://meet.example.com/${cc}-lecture-${w + 1}`]),
      ];
      await q(`insert into materials (course_id, title, description, link_url, is_published, uploaded_by)
               select $1, t, d, l, true, $5 from unnest($2::text[], $3::text[], $4::text[]) with ordinality as x(t, d, l, o) order by o`,
        [course.id, links.map(l => l[0]), links.map(l => l[1]), links.map(l => l[2]), lead]);
      n.links += links.length; n.lectures = (n.lectures || 0) + c.tut.length;
      for (const [ti, [title, summary]] of c.tut.entries()) {
        const [t] = await q(`insert into tutorials (course_id, title, summary, week_number, status, published_at, created_by) values ($1,$2,$3,$4,'published',now(),$5) returning id`, [course.id, title, summary, ti + 1, lead]);
        await q(`insert into tutorial_steps (tutorial_id, position, step_type, title, content, activity_prompt) values
                   ($1,1,'lesson',$2,$3,null), ($1,2,'lesson','Worked example',$4,null), ($1,3,'activity','Your turn',$5,$6)`,
          [t.id, `Introduction: ${title}`, `${summary} In this step you meet the key ideas for ${c.name}, in plain language.`,
           `Work through one small example together. Take your time, and write down anything that is unclear so you can ask your tutor.`,
           `Think about what you just learned.`, `In two or three sentences, explain "${title}" in your own words.`]);
        n.tutorials++;
      }
      for (const [title, brief, points, days] of c.asg) {
        const [a] = await q(`insert into assignments (course_id, title, brief, total_points, due_at, status, published_at, created_by) values ($1,$2,$3,$4,$5,'published',now(),$6) returning id`, [course.id, title, brief, points, at(days), lead]);
        work.push({ kind: 'asg', id: a.id, ci, points, past: days < 0 });
        n.assignments++;
      }
      for (const [qTitle, questions, closes] of [c.quiz, c.quiz2].filter(Boolean)) {
        const [z] = await q(`insert into quizzes (course_id, title, instructions, opens_at, closes_at, time_limit_minutes, status, published_at, created_by) values ($1,$2,$3,$4,$5,10,'published',now(),$6) returning id`,
          [course.id, qTitle, 'Three quick questions. Pick one answer for each.', at(-2, 0), at(closes), lead]);
        work.push({ kind: 'quiz', id: z.id, ci, max: questions.length });
        for (const [qi, [prompt, options]] of questions.entries()) {
          const [qq] = await q('insert into quiz_questions (quiz_id, position, prompt) values ($1,$2,$3) returning id', [z.id, qi + 1, prompt]);
          const opts = await q(`insert into quiz_options (question_id, position, option_text)
                                select $1, o, t from unnest($2::text[]) with ordinality as x(t, o) returning id, position`, [qq.id, options]);
          await q('insert into quiz_answer_keys (question_id, correct_option_id) values ($1,$2)', [qq.id, opts.find(o => o.position === 1).id]);
        }
        n.quizzes++;
      }
    }
    // 3. Class lists: every student takes five courses (one insert for all of them)
    const enrol = coursesOf.flatMap((list, si) => list.map(ci => [courseIds[ci], studentIds[si]]));
    await q('insert into enrolments (course_id, student_id, enrolled_by) select c, st, $3 from unnest($1::uuid[], $2::uuid[]) as t(c, st)', [enrol.map(e => e[0]), enrol.map(e => e[1]), s.user_id]);
    // 4. Made-up activity so the dashboards have something to show: hand-ins, marks, quiz scores and past sign-ins.
    //    The same pattern every time (no real randomness), so demos are repeatable. Saved in batches to stay quick.
    const pick = (...k) => { let h = 2166136261; for (const x of k) { h = Math.imul(h ^ (x + 1), 16777619); h ^= h >>> 13; h = Math.imul(h, 2246822519); h ^= h >>> 16; } return (h >>> 0) % 100; };
    await q('reset role');
    const sub = { a: [], st: [], url: [], hrs: [] }, mk = { a: [], st: [], mark: [] }, qa = { z: [], st: [], score: [], max: [] };
    for (const [wi, w] of work.entries()) {
      for (const [si, list] of coursesOf.entries()) {
        if (!list.includes(w.ci)) continue;
        const sid = studentIds[si], r = pick(wi, si);
        if (w.kind === 'asg' && w.past && r < 78) {
          sub.a.push(w.id); sub.st.push(sid); sub.url.push(`https://example.com/sample-work/${wi}-${si}`);
          sub.hrs.push(r % 10 === 3 ? 20 : -(12 + r % 36)); // most a day or two early, a few late
          if (r < 55) { mk.a.push(w.id); mk.st.push(sid); mk.mark.push(Math.round(w.points * (45 + pick(si, wi, 3) / 2) / 100)); }
        }
        if (w.kind === 'quiz' && r < 60) { qa.z.push(w.id); qa.st.push(sid); qa.score.push(si % 9 === 4 ? 0 : 1 + (pick(si, wi, 5) % w.max)); qa.max.push(w.max); }
      }
    }
    await q('insert into submissions (assignment_id, student_id, url) select * from unnest($1::uuid[], $2::uuid[], $3::text[])', [sub.a, sub.st, sub.url]);
    await q(`update submissions x set submitted_at = a.due_at + make_interval(hours => t.h)
               from unnest($1::uuid[], $2::uuid[], $3::int[]) as t(a, st, h) join assignments a on a.id = t.a
              where x.assignment_id = t.a and x.student_id = t.st`, [sub.a, sub.st, sub.hrs]);
    await q(`insert into marks (assignment_id, student_id, mark, feedback, released)
             select a, st, m, 'Sample feedback: clear work, check the brief for the last part.', true from unnest($1::uuid[], $2::uuid[], $3::numeric[]) as t(a, st, m)`, [mk.a, mk.st, mk.mark]);
    await q(`insert into quiz_attempts (quiz_id, student_id, attempt_number, started_at, submitted_at, score, max_score)
             select z, st, 1, now() - interval '1 day', now() - interval '1 day' + interval '6 minutes', sc, mx from unnest($1::uuid[], $2::uuid[], $3::int[], $4::int[]) as t(z, st, sc, mx)`, [qa.z, qa.st, qa.score, qa.max]);
    n.handins = sub.a.length; n.marks = mk.a.length; n.attempts = qa.z.length;
    const lg = { email: [], d: [], h: [] };
    for (const [si, st] of students.entries()) {
      if (si % 7 === 6) continue; // a few students never sign in, so "never signed in" has something to show
      for (let d = 0; d < 14; d++) if (pick(si, d, 9) < 35) { lg.email.push(st.email); lg.d.push(d); lg.h.push(pick(si, d) % 10); }
    }
    await q(`insert into login_attempts (email, succeeded, kind, attempted_at)
             select e, true, 'sign_in', now() - make_interval(days => d, hours => h) from unnest($1::text[], $2::int[], $3::int[]) as t(e, d, h)`, [lg.email, lg.d, lg.h]);
    return { tutors: tutorIds.length, students: studentIds.length, courses: courseIds.length, enrolments: coursesOf.reduce((a, l) => a + l.length, 0), ...n };
  });
  counts.linked = await linkRealAccounts(s);
  counts.portal = await addSamplePortal(s);
  counts.filled = await fillEmptyCourses(s);
  return { counts, people };
}

// Gives every sample account a fresh password and returns the list (passwords are only ever shown once).
export async function resetSamplePasswords(s) {
  const rows = await asAdminServer(s, q => q(`select id, full_name as name, email, role, coalesce(student_number, '') as student_number
                                              from profiles where email like $1 and role <> 'admin' order by role desc, full_name`, ['%@' + SAMPLE_DOMAIN]));
  const out = rows.map(r => ({ ...r, password: makePassword(n => randomBytes(n)) }));
  await asAdminServer(s, async q => { for (const r of out) await q('select private.admin_set_password($1::uuid, $2)', [r.id, r.password]); });
  return out.map(({ name, email, role, student_number, password }) => ({ name, email, role: role === 'instructor' ? 'tutor' : 'student', student_number, password }));
}

// Puts the site's real (non-sample) students into 5 sample courses each and real tutors onto 3 sample courses each,
// so whoever signs in sees full pages. Safe to run again: nothing is added twice. Removing the sample data removes these too.
export async function linkRealAccounts(s) {
  return asAdminServer(s, async q => {
    await q('set local role eduflex_app');
    const courses = (await q('select id from courses where trimester = $1 order by code', [SAMPLE_TRIMESTER])).map(r => r.id);
    if (!courses.length) return { students: 0, tutors: 0 };
    const people = await q(`select id, role from profiles where is_active and email not like $1 and role in ('student', 'instructor') order by created_at`, ['%@' + SAMPLE_DOMAIN]);
    const studs = people.filter(p => p.role === 'student'), tuts = people.filter(p => p.role === 'instructor'), n = courses.length;
    const e = studs.flatMap((p, i) => [0, 1, 2, 3, 4].map(k => [courses[(i * 3 + 4 * k) % n], p.id]));
    const t = tuts.flatMap((p, i) => [0, 1, 2].map(k => [courses[(i * 5 + 6 * k) % n], p.id]));
    if (e.length) await q(`insert into enrolments (course_id, student_id, enrolled_by) select c, p, $3 from unnest($1::uuid[], $2::uuid[]) as x(c, p) on conflict do nothing`, [e.map(x => x[0]), e.map(x => x[1]), s.user_id]);
    if (t.length) await q(`insert into course_instructors (course_id, instructor_id, assigned_by) select c, p, $3 from unnest($1::uuid[], $2::uuid[]) as x(c, p) on conflict do nothing`, [t.map(x => x[0]), t.map(x => x[1]), s.user_id]);
    return { students: studs.length, tutors: tuts.length };
  });
}

// Sample announcements for the portal home page, and weekly online consultation times for every sample tutor.
// Safe to run again: it does nothing if sample announcements are already there.
const SAMPLE_NOTICES = [
  ['Welcome to EduFlex for T1 2027', 'everyone', 'Welcome to the new trimester. Your courses, tutorials, lectures, assignments and quizzes are all under My courses. Check your Dashboard calendar each week so you never miss a due date.'],
  ['Academic integrity: important', 'students', 'All work you hand in must be your own. If you use ideas, words or code from anyone else, including AI tools, say where they came from. Talk to your tutor if you are unsure what is allowed.'],
  ['Book a consultation with your tutor', 'students', 'Every tutor runs a weekly online consultation. Find the times in the Online consultation table on the Home page and click Join at that time. Bring your questions about tutorials, assignments or quizzes.'],
  ['Mid-trimester break', 'everyone', 'There are no classes or tutorials during the mid-trimester break. Assignment due dates do not move, so plan ahead.'],
  ['Marking reminder for tutors', 'tutors', 'Please mark hand-ins within two weeks of the due date and press Release so students can see their marks and feedback.'],
];
export async function addSamplePortal(s) {
  return asAdminServer(s, async q => {
    await q('set local role eduflex_app');
    if ((await q('select count(*)::int n from announcements where is_sample'))[0].n) return { announcements: 0, consultations: 0 };
    for (const [i, [title, audience, body]] of SAMPLE_NOTICES.entries())
      await q(`insert into announcements (title, body, audience, is_sample, created_by, created_at) values ($1,$2,$3,true,$4, now() - make_interval(days => $5))`, [title, body, audience, s.user_id, i * 3]);
    const tutors = await q("select id, email from profiles where role = 'instructor' and email like $1 order by full_name", ['%@' + SAMPLE_DOMAIN]);
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], slots = [['10:00', '11:00'], ['13:00', '14:00'], ['15:30', '16:30'], ['18:00', '19:00']];
    let n = 0;
    for (const [i, t] of tutors.entries()) {
      const [a, b] = slots[i % slots.length], slug = t.email.split('@')[0];
      await q(`insert into consultations (tutor_id, day_name, starts_at, ends_at, link_url, is_sample) values ($1,$2,$3,$4,$5,true)`,
        [t.id, days[i % days.length], a, b, `https://meet.example.com/consult-${slug}`]);
      n++;
    }
    return { announcements: SAMPLE_NOTICES.length, consultations: n };
  });
}

// Starter content for real courses that are still empty, so no course page looks blank in a demo:
// four weekly tutorials, a lecture link for each week, class and tutorial links, two assignments and a quiz.
// Only empty sections are filled. Everything added is remembered in private.sample_fill so it can be removed again.
export async function fillEmptyCourses(s) {
  const day = 864e5, now = Date.now();
  const at = (days, hour = 13) => { const d = new Date(now + days * day); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };
  return asAdminServer(s, async q => {
    await q('set local role eduflex_app');
    const courses = await q(`select c.id, c.code, c.name,
        (select ci.instructor_id from course_instructors ci where ci.course_id = c.id order by ci.assigned_at limit 1) as lead,
        (select count(*) from tutorials t where t.course_id = c.id)::int as tut,
        (select count(*) from assignments a where a.course_id = c.id)::int as asg,
        (select count(*) from quizzes z where z.course_id = c.id)::int as quiz,
        (select count(*) from materials m where m.course_id = c.id)::int as mat,
        (select count(*) from materials m where m.course_id = c.id and m.title like 'Lecture %')::int as lec
      from courses c where not c.is_archived and c.trimester <> $1 order by c.code`, [SAMPLE_TRIMESTER]);
    const made = [], n = { courses: 0, tutorials: 0, lectures: 0, assignments: 0, quizzes: 0 };
    for (const c of courses) {
      if (c.tut && c.asg && c.quiz && c.mat && c.lec) continue;
      n.courses++;
      const by = c.lead || s.user_id, cc = c.code.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const weeks = [['Getting started', `What ${c.name} is about and how the course runs.`], ['Key ideas', 'The main ideas you will use all trimester.'],
                     ['Putting it into practice', 'Using the ideas on a small, real example.'], ['Review and next steps', 'Bringing it together before the assessments.']];
      if (!c.tut) for (const [i, [title, summary]] of weeks.entries()) {
        const [t] = await q(`insert into tutorials (course_id, title, summary, week_number, status, published_at, created_by) values ($1,$2,$3,$4,'published',now(),$5) returning id`, [c.id, `Week ${i + 1}: ${title}`, summary, i + 1, by]);
        await q(`insert into tutorial_steps (tutorial_id, position, step_type, title, content, activity_prompt) values
                   ($1,1,'lesson',$2,$3,null), ($1,2,'lesson','Worked example',$4,null), ($1,3,'activity','Your turn',$5,$6)`,
          [t.id, title, `${summary} This is starter content for ${c.code}; your tutor can change it at any time.`,
           'Work through one small example together. Write down anything that is unclear so you can ask your tutor.',
           'Think about what you just learned.', `In two or three sentences, explain "${title}" in your own words.`]);
        made.push(['tutorial', t.id]); n.tutorials++;
      }
      if (!c.mat || !c.lec) {
        const links = [...(c.mat ? [] : [[`Online class link (${c.code})`, 'Join the weekly live class here. This is a sample link for demos.', `https://meet.example.com/${cc}-class`],
                       [`Tutorial link (${c.code})`, 'Join the weekly tutorial session here. This is a sample link for demos.', `https://meet.example.com/${cc}-tutorial`]]),
                       ...(c.lec ? [] : weeks.map(([title, summary], i) => [`Lecture ${i + 1}: ${title}`, `Week ${i + 1} lecture recording and slides. ${summary} This is a sample link for demos.`, `https://meet.example.com/${cc}-lecture-${i + 1}`]))];
        for (const [title, description, link] of links) {
          const [m] = await q('insert into materials (course_id, title, description, link_url, is_published, uploaded_by) values ($1,$2,$3,$4,true,$5) returning id', [c.id, title, description, link, by]);
          made.push(['material', m.id]);
        }
        if (!c.lec) n.lectures += weeks.length;
      }
      if (!c.asg) for (const [title, brief, points, days] of [['Assignment 1: Short report', `Write a one-page report on what you learned in the first two weeks of ${c.code}.`, 20, -3],
                                                              ['Assignment 2: Mini project', 'Plan and build a small piece of work that uses the ideas from weeks 3 and 4. Hand in a link to it.', 30, 10]]) {
        const [a] = await q(`insert into assignments (course_id, title, brief, total_points, due_at, status, published_at, created_by) values ($1,$2,$3,$4,$5,'published',now(),$6) returning id`, [c.id, title, brief, points, at(days), by]);
        made.push(['assignment', a.id]); n.assignments++;
      }
      if (!c.quiz) {
        const [z] = await q(`insert into quizzes (course_id, title, instructions, opens_at, closes_at, time_limit_minutes, status, published_at, created_by) values ($1,$2,$3,$4,$5,10,'published',now(),$6) returning id`,
          [c.id, 'Week 1 check-in quiz', 'Three quick questions. Pick one answer for each.', at(-2, 0), at(14), by]);
        const qs = [['Where do you find this course\'s tutorials and lectures?', ['On the course page', 'In your email only', 'Nowhere', 'On a printed sheet']],
                    ['How do you hand in an assignment?', ['Paste a link to your work on the assignment page', 'Post it', 'Tell a friend', 'You don\'t need to']],
                    ['Where can you see what is due soon?', ['The Dashboard calendar', 'The Privacy page', 'The sign-in page', 'Nowhere']]];
        for (const [qi, [prompt, options]] of qs.entries()) {
          const [qq] = await q('insert into quiz_questions (quiz_id, position, prompt) values ($1,$2,$3) returning id', [z.id, qi + 1, prompt]);
          const opts = await q('insert into quiz_options (question_id, position, option_text) select $1, o, t from unnest($2::text[]) with ordinality as x(t, o) returning id, position', [qq.id, options]);
          await q('insert into quiz_answer_keys (question_id, correct_option_id) values ($1,$2)', [qq.id, opts.find(o => o.position === 1).id]);
        }
        made.push(['quiz', z.id]); n.quizzes++;
      }
    }
    await q('reset role');
    if (made.length) await q('insert into private.sample_fill (kind, id) select k, i from unnest($1::text[], $2::uuid[]) as x(k, i) on conflict do nothing', [made.map(m => m[0]), made.map(m => m[1])]);
    return n;
  });
}

// Takes the starter content back out of real courses (used by "Remove the sample data").
export async function removeFill(q) {
  for (const [kind, table] of [['quiz', 'quizzes'], ['assignment', 'assignments'], ['tutorial', 'tutorials'], ['material', 'materials']])
    await q(`delete from public.${table} where id in (select id from private.sample_fill where kind = $1)`, [kind]);
  await q('delete from private.sample_fill');
}
