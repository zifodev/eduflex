// All EduFlex server routes: sign in, the admin's 6-digit code, change password, who am I, sign out (step 2),
// the admin panel's people and courses (step 3), class lists and course files (step 4), home dashboards (step 5), tutorials (step 6),
// assignments (step 7), and quizzes and the gradebook (step 8).
import QRCode from 'qrcode';
import { randomBytes } from 'node:crypto';
import { SAMPLE_DOMAIN, SAMPLE_TRIMESTER, SAMPLE_COURSES, samplePeople, sampleLinks, makePassword } from './sample-data.js';
import { asServer, asUser, asAdminServer } from './db.js';
import { storage, FILE_TYPES, MAX_FILE_BYTES } from './storage.js';
import {
  IDLE_MINUTES, newToken, hashToken, sessionCookie, clearCookie, cookieName, readCookies,
  encrypt, decrypt, newTotpSecret, checkTotp, otpauthUrl,
} from './security.js';

const MAX_CODE_TRIES = 5;

function send(res, status, body, cookies = []) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(JSON.stringify(body));
}
async function readJson(req, max = 100_000) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > max) throw new Error('too large'); }
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim() || null;
const panelOf = v => (v === 'admin' ? 'admin' : 'site');

async function createSession(req, userId, panel, aal = 'aal1') {
  const token = newToken();
  await asServer(
    `insert into public.sessions (user_id, token_hash, panel, aal, ip_address, user_agent) values ($1,$2,$3,$4,$5,$6)`,
    [userId, hashToken(token), panel, aal, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300)]);
  return sessionCookie(panel, token);
}

// Finds the session for this panel. Ends it after 15 minutes without activity, or if the account is off or locked.
async function getSession(req, panel) {
  const token = readCookies(req)[cookieName(panel)];
  if (!token) return null;
  const rows = await asServer(
    `update public.sessions s set last_active_at = now()
       from public.profiles p, public.user_credentials c
      where s.token_hash = $1 and s.panel = $2 and s.revoked_at is null and s.expires_at > now()
        and s.last_active_at > now() - make_interval(mins => $3)
        and p.id = s.user_id and c.user_id = s.user_id
        and p.is_active and (p.locked_until is null or p.locked_until <= now())
      returning s.id, s.user_id, s.aal, s.mfa_failures, p.full_name, p.email, p.role, p.student_number,
                p.must_change_password, c.totp_enabled`,
    [hashToken(token), panel, IDLE_MINUTES]);
  return rows[0] || null;
}

// What the person has to do next before they can use the site.
function nextStep(s, panel) {
  if (s.must_change_password) return 'change-password';
  if (panel === 'admin' && !s.totp_enabled) return 'set-up-code';
  if (panel === 'admin' && s.aal !== 'aal2') return 'enter-code';
  return 'home';
}

const routes = {
  'POST /api/auth/sign-in': async (req, res) => {
    const { email = '', password = '', panel: p } = await readJson(req);
    const panel = panelOf(p);
    if (!email || !password) return send(res, 400, { error: 'Please enter your email and password.' });
    const [r] = await asServer('select * from private.check_password($1,$2,$3,$4)',
      [String(email).slice(0, 200), String(password).slice(0, 200), clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300)]);
    if (r.result === 'locked') return send(res, 423, { error: 'This account is locked for 15 minutes after too many wrong passwords. Try again later, or ask your administrator to unlock it.' });
    if (r.result === 'inactive') return send(res, 403, { error: 'This account has been switched off. Please contact your administrator.' });
    if (r.result !== 'ok') return send(res, 401, { error: 'That email and password don’t match. Please try again.' });
    if (panel === 'site' && r.role === 'admin') return send(res, 403, { error: 'Administrators sign in on the admin panel.', go: '/admin/' });
    if (panel === 'admin' && r.role !== 'admin') return send(res, 403, { error: 'This account can’t use the admin panel. Students and tutors sign in on EduFlex.', go: '/' });
    const cookie = await createSession(req, r.user_id, panel);
    const step = nextStep({ ...r, aal: 'aal1' }, panel);
    return send(res, 200, { next: step }, [cookie]);
  },

  'GET /api/auth/me': async (req, res, url) => {
    const panel = panelOf(url.searchParams.get('panel'));
    const s = await getSession(req, panel);
    if (!s) return send(res, 401, { error: 'Please sign in.' }, [clearCookie(panel)]);
    const step = nextStep(s, panel);
    const me = { name: s.full_name, email: s.email, role: s.role, student_number: s.student_number, verified_with_code: s.aal === 'aal2' };
    if (step !== 'home') return send(res, 200, { me, next: step });
    // Read through the security rules, as this person, to show what they are allowed to see.
    const view = await asUser(s, async q => panel === 'admin'
      ? {
          counts: (await q(`select (select count(*) from profiles)::int as people,
                                   (select count(*) from courses)::int as courses,
                                   (select count(*) from enrolments)::int as enrolments`))[0],
          recent: await q(`select a.created_at, a.action, a.target_table, p.full_name as actor
                             from audit_log a left join profiles p on p.id = a.actor_id
                            order by a.id desc limit 8`),
        }
      : {
          courses: await q(`select c.id, c.code, c.name, c.trimester,
                                   coalesce((select string_agg(t.full_name, ', ') from course_instructors ci
                                             join profiles t on t.id = ci.instructor_id where ci.course_id = c.id), '') as tutors,
                                   (select count(*) from enrolments e where e.course_id = c.id)::int as class_size
                              from courses c where not c.is_archived order by c.code`),
        });
    return send(res, 200, { me, next: 'home', ...view });
  },

  'POST /api/auth/change-password': async (req, res) => {
    const { panel: p, current = '', next = '' } = await readJson(req);
    const panel = panelOf(p);
    const s = await getSession(req, panel);
    if (!s) return send(res, 401, { error: 'Please sign in again.' });
    if (next.length < 12 || !/[A-Za-z]/.test(next) || !/[0-9]/.test(next))
      return send(res, 400, { error: 'Your new password needs at least 12 characters, with at least one letter and one number.' });
    if (next === current) return send(res, 400, { error: 'Please choose a password that is different from your current one.' });
    const [r] = await asServer('select * from private.check_password($1,$2,$3,$4)', [s.email, String(current).slice(0, 200), clientIp(req), 'change-password']);
    if (r.result === 'locked') return send(res, 423, { error: 'This account is now locked for 15 minutes after too many wrong passwords.' }, [clearCookie(panel)]);
    if (r.result !== 'ok') return send(res, 401, { error: 'Your current password isn’t right. Please try again.' });
    await asServer('select private.set_password($1,$2,false)', [s.email, next]); // also signs out every other device
    const cookie = await createSession(req, s.user_id, panel, s.aal);
    const fresh = { ...s, must_change_password: false };
    return send(res, 200, { next: nextStep(fresh, panel) }, [cookie]);
  },

  // Admin only: make a new authenticator secret and show it as a QR code (shown once, in the admin's own browser).
  'POST /api/auth/code-setup': async (req, res) => {
    const s = await getSession(req, 'admin');
    if (!s) return send(res, 401, { error: 'Please sign in again.' });
    if (s.must_change_password) return send(res, 400, { error: 'Please change your password first.' });
    if (s.totp_enabled) return send(res, 400, { error: 'Your authenticator app is already set up.' });
    const secret = newTotpSecret();
    await asServer('update public.user_credentials set totp_pending_enc = $2 where user_id = $1', [s.user_id, encrypt(secret)]);
    const url = otpauthUrl(secret, s.email);
    const qr = await QRCode.toString(url, { type: 'svg', margin: 1, width: 220 });
    return send(res, 200, { qr, key: secret.match(/.{1,4}/g).join(' ') });
  },

  'POST /api/auth/code-verify': async (req, res) => {
    const { code = '' } = await readJson(req);
    const s = await getSession(req, 'admin');
    if (!s) return send(res, 401, { error: 'Please sign in again.' });
    const [c] = await asServer('select totp_secret_enc, totp_pending_enc, totp_enabled, totp_last_step from public.user_credentials where user_id = $1', [s.user_id]);
    const setup = !c.totp_enabled;
    const enc = setup ? c.totp_pending_enc : c.totp_secret_enc;
    if (!enc) return send(res, 400, { error: 'Please set up your authenticator app first.' });
    const step = checkTotp(decrypt(enc), String(code).replace(/\s/g, ''));
    if (step === null || (c.totp_last_step !== null && step <= Number(c.totp_last_step))) {
      const [f] = await asServer('update public.sessions set mfa_failures = mfa_failures + 1 where id = $1 returning mfa_failures', [s.id]);
      if (f.mfa_failures >= MAX_CODE_TRIES) {
        await asServer('update public.sessions set revoked_at = now() where id = $1', [s.id]);
        return send(res, 401, { error: 'Too many wrong codes. Please sign in again.', go: '/admin/' }, [clearCookie('admin')]);
      }
      return send(res, 401, { error: `That code didn’t work. Check the time on your phone and try the newest code. ${MAX_CODE_TRIES - f.mfa_failures} tries left.` });
    }
    if (setup) {
      await asServer(`update public.user_credentials set totp_secret_enc = totp_pending_enc, totp_pending_enc = null,
                      totp_enabled = true, totp_last_step = $2 where user_id = $1`, [s.user_id, step]);
    } else {
      await asServer('update public.user_credentials set totp_last_step = $2 where user_id = $1', [s.user_id, step]);
    }
    // Swap to a new session key at the higher level, so an old key can't be reused.
    await asServer('update public.sessions set revoked_at = now() where id = $1', [s.id]);
    const cookie = await createSession(req, s.user_id, 'admin', 'aal2');
    return send(res, 200, { next: 'home' }, [cookie]);
  },

  'POST /api/auth/sign-out': async (req, res) => {
    const { panel: p } = await readJson(req);
    const panel = panelOf(p);
    const token = readCookies(req)[cookieName(panel)];
    if (token) await asServer('update public.sessions set revoked_at = now() where token_hash = $1', [hashToken(token)]);
    return send(res, 200, { ok: true }, [clearCookie(panel)]);
  },
};

// ---------- Admin panel (step 3): people and courses ----------
const PAGE_SIZE = 50;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const strongPassword = pw => typeof pw === 'string' && pw.length >= 12 && pw.length <= 200 && /[A-Za-z]/.test(pw) && /[0-9]/.test(pw);
const roleOf = v => ({ student: 'student', tutor: 'instructor', instructor: 'instructor' }[String(v || '').trim().toLowerCase()] || null);
const text = (v, max) => String(v ?? '').trim().slice(0, max);
// Where a course's files are kept: courses/<course id>/<random id>/<file name>.
const filePathFor = courseId => new RegExp(`^courses/${courseId}/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$`);

// Only a signed-in admin who has also entered their 6-digit code gets through.
async function requireAdmin(req, res) {
  const s = await getSession(req, 'admin');
  if (!s) { send(res, 401, { error: 'Please sign in again.', go: '/admin/' }, [clearCookie('admin')]); return null; }
  if (s.role !== 'admin' || s.aal !== 'aal2' || s.must_change_password) {
    send(res, 403, { error: 'Please finish signing in first.', go: '/admin/' }); return null;
  }
  return s;
}

// Turns database refusals into plain messages for the admin.
function dbError(res, e) {
  if (e.code === '23505') return send(res, 400, { error: 'Someone already uses that email or student number.' });
  if (e.code === '42501') return send(res, 403, { error: e.message.startsWith('new row') ? 'You aren’t allowed to do that.' : e.message });
  if (e.code === 'P0001') return send(res, 400, { error: e.message });
  throw e;
}

const adminRoutes = {
  // Dashboard numbers for the administrator (read only). Everything is read through the security rules.
  // Sample data: fills EduFlex with made-up tutors, students, courses and work so it looks full for demos.
  // Everything is tagged (emails end in @sample.eduflex.test, courses use one sample trimester), so it can be removed in one go.
  'GET /api/admin/sample-data': async (req, res, url, s) => {
    const [r] = await asUser(s, q => q(`select (select count(*) from profiles where email like $1)::int as people,
                                               (select count(*) from courses where trimester = $2)::int as courses`,
                                        ['%@' + SAMPLE_DOMAIN, SAMPLE_TRIMESTER]));
    return send(res, 200, { loaded: r.people > 0 || r.courses > 0, people: r.people, courses: r.courses });
  },

  'POST /api/admin/sample-data': async (req, res, url, s) => {
    const [have] = await asUser(s, q => q(`select (select count(*) from profiles where email like $1)::int as people,
                                                  (select count(*) from courses where trimester = $2)::int as courses`,
                                           ['%@' + SAMPLE_DOMAIN, SAMPLE_TRIMESTER]));
    if (have.people || have.courses) return send(res, 409, { error: 'Sample data is already loaded. Remove it first if you want to load it again.' });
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
    return send(res, 200, { counts, accounts: people.map(({ name, email, role, student_number, password }) => ({ name, email, role, student_number: student_number || '', password })) });
  },

  'POST /api/admin/sample-data/remove': async (req, res, url, s) => {
    const out = await asAdminServer(s, async q => {
      await q('delete from login_attempts where email like $1', ['%@' + SAMPLE_DOMAIN]);
      await q('set local role eduflex_app');
      const c = await q('delete from courses where trimester = $1 returning id', [SAMPLE_TRIMESTER]);
      const p = await q('delete from profiles where email like $1 and role <> \'admin\' returning id', ['%@' + SAMPLE_DOMAIN]);
      return { courses: c.length, people: p.length };
    });
    return send(res, 200, out);
  },

  'GET /api/admin/overview': async (req, res, url, s) => {
    const out = await asUser(s, async q => {
      const one = async sql => (await q(sql))[0];
      return {
        people: await one(`select count(*) filter (where role = 'student')::int as students,
                                  count(*) filter (where role = 'instructor')::int as tutors,
                                  count(*) filter (where role = 'admin')::int as admins,
                                  count(*) filter (where not is_active)::int as off,
                                  count(*) filter (where coalesce(locked_until > now(), false))::int as locked
                             from profiles`),
        never_signed_in: await one(`select count(*)::int as n from profiles p where p.is_active and p.role <> 'admin'
                                       and not exists (select 1 from login_attempts l where l.email = p.email and l.succeeded and l.kind = 'sign_in')`),
        courses: await one(`select count(*) filter (where not is_archived)::int as active, count(*) filter (where is_archived)::int as archived from courses`),
        enrolments: (await one('select count(*)::int as n from enrolments')).n,
        content: await one(`select
            (select count(*) from tutorials where status = 'published')::int as tutorials_live, (select count(*) from tutorials where status = 'draft')::int as tutorials_draft,
            (select count(*) from assignments where status = 'published')::int as assignments_live, (select count(*) from assignments where status = 'draft')::int as assignments_draft,
            (select count(*) from quizzes where status = 'published')::int as quizzes_live, (select count(*) from quizzes where status = 'draft')::int as quizzes_draft,
            (select count(*) from materials)::int as files`),
        per_course: await q(`select c.id, c.code, c.name, c.trimester,
                                    (select count(*) from enrolments e where e.course_id = c.id)::int as students,
                                    (select count(*) from course_instructors ci where ci.course_id = c.id)::int as tutors,
                                    (select count(*) from tutorials t where t.course_id = c.id)::int as tutorials,
                                    (select count(*) from assignments a where a.course_id = c.id)::int as assignments,
                                    (select count(*) from quizzes z where z.course_id = c.id)::int as quizzes
                               from courses c where not c.is_archived order by c.code`),
        locked: await q(`select id, full_name, email from profiles where coalesce(locked_until > now(), false) order by full_name limit 10`),
        activity: await q(`select to_char(d::date, 'YYYY-MM-DD') as day,
                                  (select count(*) from audit_log a where a.created_at::date = d::date)::int as n
                             from generate_series(now()::date - 13, now()::date, interval '1 day') d order by d`),
        recent: await q(`select a.created_at, a.action, a.target_table, p.full_name as actor
                           from audit_log a left join profiles p on p.id = a.actor_id order by a.id desc limit 10`),
        // Successful sign-ins per day (how many people actually use the site)
        logins: await q(`select to_char(d::date, 'YYYY-MM-DD') as day,
                                (select count(distinct l.email) from login_attempts l where l.succeeded and l.kind = 'sign_in' and l.attempted_at::date = d::date)::int as n
                           from generate_series(now()::date - 13, now()::date, interval '1 day') d order by d`),
        // Work due in the next 14 days across every course, with how many have handed in
        upcoming: await q(`select * from (
            select 'assignment' as kind, a.id, a.title, a.due_at as at, c.code, c.id as course_id,
                   (select count(*) from enrolments e where e.course_id = c.id)::int as enrolled,
                   (select count(distinct x.student_id) from submissions x where x.assignment_id = a.id)::int as done
              from assignments a join courses c on c.id = a.course_id
             where a.status = 'published' and not c.is_archived and a.due_at between now() and now() + interval '14 days'
            union all
            select 'quiz', z.id, z.title, z.closes_at, c.code, c.id,
                   (select count(*) from enrolments e where e.course_id = c.id)::int,
                   (select count(distinct x.student_id) from quiz_attempts x where x.quiz_id = z.id and x.submitted_at is not null)::int
              from quizzes z join courses c on c.id = z.course_id
             where z.status = 'published' and not c.is_archived and z.closes_at between now() and now() + interval '14 days'
          ) u order by at limit 12`),
        // Students who may need help: missed deadlines (nothing handed in) or low quiz scores
        at_risk: await q(`select * from (
            select p.id, p.full_name, p.email, p.student_number,
                   (select count(*) from assignments a join enrolments e on e.course_id = a.course_id and e.student_id = p.id
                     where a.status = 'published' and a.due_at < now()
                       and not exists (select 1 from submissions x where x.assignment_id = a.id and x.student_id = p.id))::int as missed,
                   (select round(100.0 * sum(score) / nullif(sum(max_score), 0))::int from quiz_attempts x
                     where x.student_id = p.id and x.submitted_at is not null) as quiz_pct
              from profiles p where p.role = 'student' and p.is_active) r
          where missed > 0 or quiz_pct < 50 order by missed desc, quiz_pct asc nulls last, full_name limit 50`),
      };
    });
    return send(res, 200, out);
  },

  // Every tutorial, assignment or quiz in every course, so the administrator can find and edit any of them from one page.
  'GET /api/admin/content': async (req, res, url, s) => {
    const type = ['tutorial', 'assignment', 'quiz'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'tutorial';
    const sql = {
      tutorial: `select t.id, t.course_id, t.title, t.status, t.week_number as extra_n, null::timestamptz as when_at, t.updated_at from tutorials t`,
      assignment: `select t.id, t.course_id, t.title, t.status, t.total_points as extra_n, t.due_at as when_at, t.updated_at from assignments t`,
      quiz: `select t.id, t.course_id, t.title, t.status, null::int as extra_n, t.closes_at as when_at, t.updated_at from quizzes t`,
    }[type];
    const out = await asUser(s, async q => ({
      type,
      courses: await q('select id, code, name, trimester, is_archived from courses order by is_archived, code'),
      items: await q(`${sql} order by t.updated_at desc`),
    }));
    return send(res, 200, out);
  },

  'GET /api/admin/people': async (req, res, url, s) => {
    const search = text(url.searchParams.get('q'), 100).replace(/[\\%_]/g, c => '\\' + c);
    const role = roleOf(url.searchParams.get('role')) || '';
    const status = ['active', 'off', 'locked'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : '';
    const page = Math.max(0, Number.parseInt(url.searchParams.get('page'), 10) || 0);
    const out = await asUser(s, async q => ({
      people: await q(`select p.id, p.full_name, p.email, p.role, p.student_number, p.is_active, p.created_at,
                              coalesce(p.locked_until > now(), false) as locked,
                              (select max(l.attempted_at) from login_attempts l
                                where l.email = p.email and l.succeeded and l.kind = 'sign_in') as last_sign_in,
                              count(*) over ()::int as total
                         from profiles p
                        where ($1 = '' or p.full_name ilike '%' || $1 || '%' or p.email ilike '%' || $1 || '%'
                               or coalesce(p.student_number, '') ilike '%' || $1 || '%')
                          and ($2 = '' or p.role::text = $2)
                          and ($3 = '' or ($3 = 'active' and p.is_active) or ($3 = 'off' and not p.is_active)
                               or ($3 = 'locked' and p.locked_until > now()))
                        order by p.role, lower(p.full_name)
                        limit ${PAGE_SIZE} offset $4`, [search, role, status, page * PAGE_SIZE]),
      totals: await q(`select role::text, count(*)::int as n from profiles group by role`),
    }));
    const total = out.people[0]?.total ?? 0;
    out.people.forEach(p => { delete p.total; p.is_me = p.id === s.user_id; });
    return send(res, 200, { ...out, total, page, page_size: PAGE_SIZE });
  },

  // Add one person. The admin chooses their first password and gives it to them.
  'POST /api/admin/people': async (req, res, url, s) => {
    const b = await readJson(req);
    const [r] = await asAdminServer(s, q => q('select * from private.admin_create_account($1,$2,$3::public.user_role,$4,$5)',
      [text(b.full_name, 200), text(b.email, 250), roleOf(b.role), text(b.student_number, 40), String(b.password ?? '').slice(0, 200)]));
    if (r.status !== 'added') return send(res, 400, { error: r.message });
    return send(res, 200, { id: r.user_id });
  },

  // Add up to 25 people from a CSV at a time. Each row is added or skipped with a reason.
  'POST /api/admin/people/bulk': async (req, res, url, s) => {
    const { rows } = await readJson(req);
    if (!Array.isArray(rows) || rows.length === 0) return send(res, 400, { error: 'There are no rows to add.' });
    if (rows.length > 25) return send(res, 400, { error: 'Please send at most 25 rows at a time.' });
    const results = await asAdminServer(s, async q => {
      const out = [];
      for (const b of rows) {
        const [r] = await q('select * from private.admin_create_account($1,$2,$3::public.user_role,$4,$5)',
          [text(b?.full_name, 200), text(b?.email, 250), roleOf(b?.role), text(b?.student_number, 40), String(b?.password ?? '').slice(0, 200)]);
        out.push({ email: text(b?.email, 250), status: r.status, message: r.message });
      }
      return out;
    });
    return send(res, 200, { results });
  },

  'POST /api/admin/people/update': async (req, res, url, s) => {
    const b = await readJson(req);
    const id = text(b.id, 40);
    const name = text(b.full_name, 120);
    const email = text(b.email, 200).toLowerCase();
    if (!name) return send(res, 400, { error: 'Please enter a name.' });
    if (!EMAIL_RE.test(email)) return send(res, 400, { error: 'That email address doesn’t look right.' });
    return asUser(s, async q => {
      const [t] = await q(`select p.id, p.role, p.email, p.is_active,
                                  (select count(*) from course_instructors ci where ci.instructor_id = p.id)::int as teaching,
                                  (select count(*) from enrolments e where e.student_id = p.id)::int as enrolled
                             from profiles p where p.id::text = $1`, [id]);
      if (!t) return send(res, 404, { error: 'That account doesn’t exist.' });
      let role = t.role, active = t.is_active;
      if (t.role !== 'admin') {
        role = roleOf(b.role);
        if (!role) return send(res, 400, { error: 'The role must be student or tutor.' });
        active = b.is_active !== false;
      } else if (email !== t.email || b.is_active === false) {
        return send(res, 400, { error: 'For admin accounts you can only change the name here.' });
      }
      if (role !== t.role && t.teaching) return send(res, 400, { error: `This tutor teaches ${t.teaching} course(s). Remove them from those courses first, then change the role.` });
      if (role !== t.role && t.enrolled) return send(res, 400, { error: `This student is in ${t.enrolled} course(s). Remove them from those courses first, then change the role.` });
      const sn = role === 'student' ? (text(b.student_number, 40) || null) : null;
      // A refusal here (for example an email someone else uses) is thrown, so nothing is saved, then explained by dbError.
      await q(`update profiles set full_name = $2, email = $3, role = $4::user_role, student_number = $5, is_active = $6 where id = $1`,
        [t.id, name, email, role, sn, active]);
      return send(res, 200, { ok: true });
    });
  },

  // A new password for someone who forgot theirs. They are signed out everywhere.
  'POST /api/admin/people/password': async (req, res, url, s) => {
    const { id, password } = await readJson(req);
    if (!strongPassword(password)) return send(res, 400, { error: 'The password needs at least 12 characters, with a letter and a number.' });
    try {
      await asAdminServer(s, q => q('select private.admin_set_password($1::uuid, $2)', [text(id, 40), password]));
    } catch (e) { if (e.code === '22P02') return send(res, 404, { error: 'That account doesn’t exist.' }); return dbError(res, e); }
    return send(res, 200, { ok: true });
  },

  'POST /api/admin/people/unlock': async (req, res, url, s) => {
    const { id } = await readJson(req);
    try {
      await asAdminServer(s, q => q('select private.admin_unlock($1::uuid)', [text(id, 40)]));
    } catch (e) { if (e.code === '22P02') return send(res, 404, { error: 'That account doesn’t exist.' }); return dbError(res, e); }
    return send(res, 200, { ok: true });
  },

  'GET /api/admin/courses': async (req, res, url, s) => {
    const out = await asUser(s, async q => ({
      courses: await q(`select c.id, c.code, c.name, c.trimester, c.description, c.is_archived,
                               coalesce((select json_agg(json_build_object('id', t.id, 'name', t.full_name) order by t.full_name)
                                           from course_instructors ci join profiles t on t.id = ci.instructor_id
                                          where ci.course_id = c.id), '[]') as tutors,
                               (select count(*) from enrolments e where e.course_id = c.id)::int as class_size
                          from courses c order by c.is_archived, c.trimester desc, c.code`),
      tutors: await q(`select id, full_name, email from profiles where role = 'instructor' and is_active order by lower(full_name)`),
    }));
    return send(res, 200, out);
  },

  // Add a course, or save changes to one (when an id is sent).
  'POST /api/admin/courses': async (req, res, url, s) => {
    const b = await readJson(req);
    const code = text(b.code, 20).toUpperCase(), name = text(b.name, 150), trimester = text(b.trimester, 40);
    const description = text(b.description, 2000) || null;
    if (!code || !name || !trimester) return send(res, 400, { error: 'Please fill in the course code, name and trimester.' });
    let rows;
    try {
      rows = await asUser(s, q => b.id
        ? q('update courses set code = $2, name = $3, trimester = $4, description = $5 where id::text = $1 returning id',
            [text(b.id, 40), code, name, trimester, description])
        : q('insert into courses (code, name, trimester, description, created_by) values ($1,$2,$3,$4,$5) returning id',
            [code, name, trimester, description, s.user_id]));
    } catch (e) {
      if (e.code === '23505') return send(res, 400, { error: `There is already a ${code} course in ${trimester}.` });
      throw e;
    }
    if (!rows.length) return send(res, 404, { error: 'That course doesn’t exist.' });
    return send(res, 200, { id: rows[0].id });
  },

  // Archive hides a course from students and tutors without deleting anything. Restore brings it back.
  'POST /api/admin/courses/archive': async (req, res, url, s) => {
    const { id, archived } = await readJson(req);
    const rows = await asUser(s, q => q('update courses set is_archived = $2 where id::text = $1 returning id', [text(id, 40), archived === true]));
    if (!rows.length) return send(res, 404, { error: 'That course doesn’t exist.' });
    return send(res, 200, { ok: true });
  },

  'POST /api/admin/courses/tutors': async (req, res, url, s) => {
    const { course_id, tutor_id, action } = await readJson(req);
    return asUser(s, async q => {
      if (action === 'remove') {
        await q('delete from course_instructors where course_id::text = $1 and instructor_id::text = $2', [text(course_id, 40), text(tutor_id, 40)]);
        return send(res, 200, { ok: true });
      }
      const [t] = await q(`select id from profiles where id::text = $1 and role = 'instructor' and is_active`, [text(tutor_id, 40)]);
      if (!t) return send(res, 400, { error: 'Please pick an active tutor.' });
      const [c] = await q('select id from courses where id::text = $1', [text(course_id, 40)]);
      if (!c) return send(res, 404, { error: 'That course doesn’t exist.' });
      await q('insert into course_instructors (course_id, instructor_id, assigned_by) values ($1,$2,$3) on conflict do nothing', [c.id, t.id, s.user_id]);
      return send(res, 200, { ok: true });
    });
  },

  // ----- Step 4: class lists -----
  'GET /api/admin/enrolments': async (req, res, url, s) => {
    const id = text(url.searchParams.get('course_id'), 40);
    const out = await asUser(s, async q => {
      const [course] = await q('select id, code, name, trimester, is_archived from courses where id::text = $1', [id]);
      if (!course) return null;
      return {
        course,
        students: await q(`select p.id, p.full_name, p.email, p.student_number, p.is_active, e.enrolled_at,
                                  b.full_name as enrolled_by
                             from enrolments e join profiles p on p.id = e.student_id
                             left join profiles b on b.id = e.enrolled_by
                            where e.course_id = $1 order by lower(p.full_name)`, [course.id]),
        imports: await q(`select i.file_name, i.rows_total, i.rows_added, i.rows_skipped, i.created_at, p.full_name as by
                            from enrolment_imports i left join profiles p on p.id = i.uploaded_by
                           where i.course_id = $1 order by i.created_at desc limit 5`, [course.id]),
      };
    });
    if (!out) return send(res, 404, { error: 'That course doesn’t exist.' });
    return send(res, 200, out);
  },

  // Students who could join this class (active, not already in it), for the "Add a student" search box.
  'GET /api/admin/enrolments/find': async (req, res, url, s) => {
    const id = text(url.searchParams.get('course_id'), 40);
    const search = text(url.searchParams.get('q'), 100).replace(/[\\%_]/g, c => '\\' + c);
    if (search.length < 2) return send(res, 200, { students: [] });
    const students = await asUser(s, q => q(`select p.id, p.full_name, p.email, p.student_number
                                               from profiles p
                                              where p.role = 'student' and p.is_active
                                                and not exists (select 1 from enrolments e where e.course_id::text = $1 and e.student_id = p.id)
                                                and (p.full_name ilike '%' || $2 || '%' or p.email ilike '%' || $2 || '%'
                                                     or coalesce(p.student_number, '') ilike '%' || $2 || '%')
                                              order by lower(p.full_name) limit 8`, [id, search]));
    return send(res, 200, { students });
  },

  'POST /api/admin/enrolments': async (req, res, url, s) => {
    const { course_id, student_id } = await readJson(req);
    return asUser(s, async q => {
      const [c] = await q('select id from courses where id::text = $1', [text(course_id, 40)]);
      if (!c) return send(res, 404, { error: 'That course doesn’t exist.' });
      const rows = await q(`insert into enrolments (course_id, student_id, enrolled_by)
                            select $1, p.id, $3 from profiles p where p.id::text = $2
                            on conflict do nothing returning student_id`, [c.id, text(student_id, 40), s.user_id]);
      if (!rows.length) {
        const [p] = await q('select 1 from profiles where id::text = $1', [text(student_id, 40)]);
        return send(res, 400, { error: p ? 'This student is already in the class.' : 'That student account doesn’t exist.' });
      }
      return send(res, 200, { ok: true });
    });
  },

  'POST /api/admin/enrolments/remove': async (req, res, url, s) => {
    const { course_id, student_ids } = await readJson(req);
    if (!Array.isArray(student_ids) || !student_ids.length) return send(res, 400, { error: 'Please pick at least one student.' });
    if (student_ids.length > 2000) return send(res, 400, { error: 'Please remove at most 2,000 students at a time.' });
    const rows = await asUser(s, q => q(`delete from enrolments where course_id::text = $1 and student_id::text = any($2::text[])
                                         returning student_id`, [text(course_id, 40), student_ids.map(v => text(v, 40))]));
    return send(res, 200, { removed: rows.length });
  },

  // Put many students in a class from a CSV file. Each row gives an email, a student number, or both.
  // With save = false nothing changes: the admin sees what would happen first.
  'POST /api/admin/enrolments/import': async (req, res, url, s) => {
    const b = await readJson(req, 400_000);
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length) return send(res, 400, { error: 'There are no rows in this file.' });
    if (rows.length > 2000) return send(res, 400, { error: 'Please use at most 2,000 rows in one file.' });
    const input = rows.map((r, i) => ({ n: i + 1, email: text(r?.email, 250).toLowerCase(), student_number: text(r?.student_number, 40) }));
    return asUser(s, async q => {
      const [c] = await q('select id, is_archived from courses where id::text = $1', [text(b.course_id, 40)]);
      if (!c) return send(res, 404, { error: 'That course doesn’t exist.' });
      if (c.is_archived) return send(res, 400, { error: 'This course is archived. Restore it first.' });
      const found = await q(`select i.n, pe.id as e_id, pn.id as n_id,
                                    coalesce(pe.full_name, pn.full_name) as name,
                                    coalesce(pe.role, pn.role)::text as role, coalesce(pe.is_active, pn.is_active) as active
                               from json_to_recordset($1::json) as i(n int, email text, student_number text)
                               left join profiles pe on i.email <> '' and pe.email = i.email
                               left join profiles pn on i.student_number <> '' and pn.student_number = i.student_number
                              order by i.n`, [JSON.stringify(input)]);
      const inClass = new Set((await q('select student_id from enrolments where course_id = $1', [c.id])).map(r => r.student_id));
      const seen = new Set();
      const results = found.map((f, i) => {
        const r = { n: f.n, email: input[i].email, student_number: input[i].student_number, name: f.name || '' };
        const id = f.e_id || f.n_id;
        if (!r.email && !r.student_number) return { ...r, status: 'skip', message: 'No email or student number' };
        if (f.e_id && f.n_id && f.e_id !== f.n_id) return { ...r, name: '', status: 'skip', message: 'Email and student number belong to different people' };
        if (!id) return { ...r, status: 'skip', message: 'No account found. Add the student on the People page first' };
        if (f.role !== 'student') return { ...r, status: 'skip', message: 'This account is not a student' };
        if (!f.active) return { ...r, status: 'skip', message: 'This student’s account is switched off' };
        if (seen.has(id)) return { ...r, status: 'skip', message: 'Appears earlier in the file' };
        seen.add(id);
        if (inClass.has(id)) return { ...r, status: 'already', message: 'Already in the class' };
        return { ...r, id, status: 'add', message: 'Will be added' };
      });
      const toAdd = results.filter(r => r.status === 'add').map(r => r.id);
      const summary = { total: results.length, add: toAdd.length,
        already: results.filter(r => r.status === 'already').length, skip: results.filter(r => r.status === 'skip').length };
      if (b.save !== true) {
        results.forEach(r => delete r.id);
        return send(res, 200, { saved: false, summary, results });
      }
      const added = toAdd.length ? await q(`insert into enrolments (course_id, student_id, enrolled_by)
                                            select $1, x, $3 from unnest($2::uuid[]) as x
                                            on conflict do nothing returning student_id`, [c.id, toAdd, s.user_id]) : [];
      const problems = results.filter(r => r.status === 'skip').slice(0, 500)
        .map(r => ({ row: r.n, email: r.email, student_number: r.student_number, reason: r.message }));
      await q(`insert into enrolment_imports (course_id, file_name, rows_total, rows_added, rows_skipped, error_report, uploaded_by)
               values ($1,$2,$3,$4,$5,$6,$7)`,
        [c.id, text(b.file_name, 200) || 'class-list.csv', results.length, added.length, results.length - added.length, JSON.stringify(problems), s.user_id]);
      results.forEach(r => { delete r.id; if (r.status === 'add') r.message = 'Added'; });
      return send(res, 200, { saved: true, summary: { ...summary, add: added.length }, results });
    });
  },

  // ----- Step 4: course files and links -----
  'GET /api/admin/materials': async (req, res, url, s) => {
    const id = text(url.searchParams.get('course_id'), 40);
    const out = await asUser(s, async q => {
      const [course] = await q('select id, code, name, trimester, is_archived from courses where id::text = $1', [id]);
      if (!course) return null;
      return {
        course,
        materials: await q(`select m.id, m.title, m.description, m.file_name, m.file_size, m.content_type, m.link_url,
                                   m.is_published, m.created_at, m.updated_at, p.full_name as uploaded_by
                              from materials m left join profiles p on p.id = m.uploaded_by
                             where m.course_id = $1 order by m.created_at desc`, [course.id]),
      };
    });
    if (!out) return send(res, 404, { error: 'That course doesn’t exist.' });
    return send(res, 200, { ...out, storage_ready: storage.ready(), max_bytes: MAX_FILE_BYTES, types: FILE_TYPES });
  },

  // The browser asks here for a one-time permit to send a file straight to private storage.
  'POST /api/admin/materials/upload': async (req, res, url, s) => {
    if (!storage.ready()) return send(res, 503, { error: 'File storage isn’t set up yet.' });
    const body = await readJson(req);
    try {
      const out = await storage.handleUpload(body, req, async (pathname, clientPayload) => {
        let courseId = '';
        try { courseId = String(JSON.parse(clientPayload || '{}').course_id || ''); } catch { /* checked below */ }
        const [c] = await asUser(s, q => q('select id from courses where id::text = $1', [courseId.slice(0, 40)]));
        if (!c) throw new Error('That course doesn’t exist.');
        if (!filePathFor(c.id).test(pathname)) throw new Error('That file name isn’t allowed.');
      });
      return send(res, 200, out);
    } catch (e) {
      return send(res, 400, { error: e?.message === 'That course doesn’t exist.' || e?.message === 'That file name isn’t allowed.'
        ? e.message : 'The upload couldn’t start. Please try again.' });
    }
  },

  // Save a file (after it has been uploaded) or a web link as course material.
  'POST /api/admin/materials': async (req, res, url, s) => {
    const b = await readJson(req);
    const title = text(b.title, 200), description = text(b.description, 2000) || null;
    if (!title) return send(res, 400, { error: 'Please give it a title.' });
    const [c] = await asUser(s, q => q('select id from courses where id::text = $1', [text(b.course_id, 40)]));
    if (!c) return send(res, 404, { error: 'That course doesn’t exist.' });
    let file = { path: null, url: null, name: null, size: null, type: null }, link = null;
    if (b.pathname) {
      const path = String(b.pathname).slice(0, 400);
      if (!filePathFor(c.id).test(path)) return send(res, 400, { error: 'That file name isn’t allowed.' });
      const info = await storage.info(path);
      if (!info) return send(res, 400, { error: 'The file didn’t finish uploading. Please try again.' });
      if (info.size > MAX_FILE_BYTES || !FILE_TYPES[info.contentType]) {
        await storage.remove(path).catch(() => {});
        return send(res, 400, { error: 'This type or size of file isn’t allowed.' });
      }
      file = { path, url: info.url, name: text(b.file_name, 200) || path.split('/').pop(), size: info.size, type: info.contentType };
    } else {
      link = text(b.link_url, 1000);
      if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(link)) return send(res, 400, { error: 'Please enter a full web address that starts with https://' });
    }
    const [m] = await asUser(s, q => q(`insert into materials (course_id, title, description, file_url, file_name, link_url, is_published,
                                                              uploaded_by, storage_path, file_size, content_type)
                                        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [c.id, title, description, file.url, file.name, link, b.is_published !== false, s.user_id, file.path, file.size, file.type]));
    return send(res, 200, { id: m.id });
  },

  'POST /api/admin/materials/update': async (req, res, url, s) => {
    const b = await readJson(req);
    const title = text(b.title, 200);
    if (!title) return send(res, 400, { error: 'Please give it a title.' });
    const rows = await asUser(s, q => q(`update materials set title = $2, description = $3, is_published = $4
                                          where id::text = $1 returning id`,
      [text(b.id, 40), title, text(b.description, 2000) || null, b.is_published !== false]));
    if (!rows.length) return send(res, 404, { error: 'That file doesn’t exist.' });
    return send(res, 200, { ok: true });
  },

  // Removes the material, and its file from storage too.
  'POST /api/admin/materials/remove': async (req, res, url, s) => {
    const { id } = await readJson(req);
    const rows = await asUser(s, q => q('delete from materials where id::text = $1 returning storage_path', [text(id, 40)]));
    if (!rows.length) return send(res, 404, { error: 'That file doesn’t exist.' });
    if (rows[0].storage_path) await storage.remove(rows[0].storage_path).catch(e => console.error('file not removed', e));
    return send(res, 200, { ok: true });
  },
};
for (const [k, fn] of Object.entries(adminRoutes)) {
  routes[k] = async (req, res, url) => {
    const s = await requireAdmin(req, res);
    if (!s) return;
    try { return await fn(req, res, url, s); } catch (e) { return dbError(res, e); }
  };
}

// ----- Step 4: what students and tutors see, and opening course files -----
function sendPage(res, status, message) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EduFlex</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1f2937">
<h1 style="font-size:1.25rem">${message}</h1><p><a href="/">Back to EduFlex</a></p></body>`);
}

routes['GET /api/course'] = async (req, res, url) => {
  const s = await getSession(req, 'site');
  if (!s) return send(res, 401, { error: 'Please sign in.', go: '/' }, [clearCookie('site')]);
  if (nextStep(s, 'site') !== 'home') return send(res, 403, { error: 'Please finish signing in first.', go: '/' });
  const id = text(url.searchParams.get('id'), 40);
  const out = await asUser(s, async q => {
    const [course] = await q('select id, code, name, trimester, description from courses where id::text = $1 and not is_archived', [id]);
    if (!course) return null;
    const teaches = s.role === 'instructor'
      && (await q('select 1 from course_instructors where course_id = $1 and instructor_id = $2', [course.id, s.user_id])).length > 0;
    return {
      course,
      tutors: await q(`select t.full_name as name, t.email from course_instructors ci join profiles t on t.id = ci.instructor_id
                        where ci.course_id = $1 order by t.full_name`, [course.id]),
      materials: await q(`select id, title, description, file_name, file_size, content_type, link_url, is_published, created_at
                            from materials where course_id = $1 order by created_at desc`, [course.id]),
      students: teaches
        ? await q(`select p.full_name, p.email, p.student_number from enrolments e join profiles p on p.id = e.student_id
                    where e.course_id = $1 order by lower(p.full_name)`, [course.id])
        : null,
      teaches,
    };
  });
  if (!out) return send(res, 404, { error: 'This course isn’t available to you.' });
  return send(res, 200, out);
};

// Step 5: the home dashboard for a student or a tutor. Everything is read as that person,
// so the database's rules decide what they can see (students never see drafts or other courses).
// Calendar: what is due and when, one month at a time. Students see whether they have handed each one in.
routes['GET /api/calendar'] = async (req, res, url) => {
  const s = await getSession(req, 'site');
  if (!s) return send(res, 401, { error: 'Please sign in.', go: '/' }, [clearCookie('site')]);
  if (nextStep(s, 'site') !== 'home') return send(res, 403, { error: 'Please finish signing in first.', go: '/' });
  const m = /^(\d{4})-(\d{2})$/.exec(url.searchParams.get('month') || '');
  const first = m ? new Date(Date.UTC(+m[1], +m[2] - 1, 1)) : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  if (Number.isNaN(first.getTime())) return send(res, 400, { error: 'That month doesn’t look right.' });
  const from = new Date(first.getTime() - 2 * 864e5).toISOString();
  const to = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) + 2 * 864e5).toISOString();
  const me = s.user_id, tutor = s.role === 'instructor';
  const items = await asUser(s, async q => {
    const courses = tutor
      ? await q('select c.id from courses c join course_instructors ci on ci.course_id = c.id and ci.instructor_id = $1 where not c.is_archived', [me])
      : await q('select c.id from courses c join enrolments e on e.course_id = c.id and e.student_id = $1 where not c.is_archived', [me]);
    const ids = courses.map(c => c.id);
    return q(`
      select * from (
        select 'assignment' as kind, a.id, a.title, a.due_at as at, c.code, c.id as course_id,
               exists (select 1 from submissions x where x.assignment_id = a.id and x.student_id = $1) as done
          from assignments a join courses c on c.id = a.course_id
         where a.course_id = any($2::uuid[]) and a.status = 'published' and a.due_at >= $3 and a.due_at < $4
        union all
        select 'quiz', z.id, z.title, z.closes_at, c.code, c.id,
               exists (select 1 from quiz_attempts x where x.quiz_id = z.id and x.student_id = $1 and x.submitted_at is not null)
          from quizzes z join courses c on c.id = z.course_id
         where z.course_id = any($2::uuid[]) and z.status = 'published' and z.closes_at >= $3 and z.closes_at < $4
      ) u order by at, title`, [me, ids, from, to]);
  });
  return send(res, 200, { role: tutor ? 'tutor' : 'student', month: first.toISOString().slice(0, 7), items });
};

routes['GET /api/dashboard'] = async (req, res) => {
  const s = await getSession(req, 'site');
  if (!s) return send(res, 401, { error: 'Please sign in.', go: '/' }, [clearCookie('site')]);
  if (nextStep(s, 'site') !== 'home') return send(res, 403, { error: 'Please finish signing in first.', go: '/' });
  const me = s.user_id;
  const out = await asUser(s, async q => {
    if (s.role === 'instructor') {
      const courses = await q(`
        select c.id, c.code, c.name, c.trimester,
               (select count(*) from enrolments e where e.course_id = c.id)::int as class_size,
               (select count(*) from materials m where m.course_id = c.id)::int as files,
               (select count(*) from tutorials t where t.course_id = c.id and t.status = 'published')::int as tutorials_live,
               (select count(*) from tutorials t where t.course_id = c.id and t.status = 'draft')::int as tutorials_draft,
               (select json_build_object('title', a.title, 'due_at', a.due_at) from assignments a
                 where a.course_id = c.id and a.status = 'published' and a.due_at > now() order by a.due_at limit 1) as next_due
          from courses c join course_instructors ci on ci.course_id = c.id and ci.instructor_id = $1
         where not c.is_archived order by c.code`, [me]);
      const ids = courses.map(c => c.id);
      const toMark = await q(`
        select a.id, a.title, a.due_at, c.code, c.id as course_id, count(*)::int as waiting
          from assignments a join courses c on c.id = a.course_id
          join (select distinct assignment_id, student_id from submissions) sub on sub.assignment_id = a.id
         where a.course_id = any($1::uuid[])
           and not exists (select 1 from marks k where k.assignment_id = a.id and k.student_id = sub.student_id)
         group by a.id, a.title, a.due_at, c.code, c.id order by a.due_at`, [ids]);
      const upcoming = await q(`
        select * from (
          select 'assignment' as kind, a.id, a.title, a.due_at as at, c.code, c.id as course_id,
                 (select count(distinct x.student_id) from submissions x where x.assignment_id = a.id)::int as done,
                 (select count(*) from enrolments e where e.course_id = c.id)::int as of
            from assignments a join courses c on c.id = a.course_id
           where a.course_id = any($1::uuid[]) and a.status = 'published' and a.due_at > now() and a.due_at < now() + interval '14 days'
          union all
          select 'quiz', z.id, z.title, z.closes_at, c.code, c.id,
                 (select count(distinct x.student_id) from quiz_attempts x where x.quiz_id = z.id and x.submitted_at is not null)::int,
                 (select count(*) from enrolments e where e.course_id = c.id)::int
            from quizzes z join courses c on c.id = z.course_id
           where z.course_id = any($1::uuid[]) and z.status = 'published' and z.closes_at > now() and z.opens_at < now() + interval '14 days'
        ) u order by at limit 12`, [ids]);
      const drafts = await q(`
        select * from (
          select 'tutorial' as kind, t.title, c.code, c.id as course_id from tutorials t join courses c on c.id = t.course_id
           where t.course_id = any($1::uuid[]) and t.status = 'draft'
          union all
          select 'assignment', a.title, c.code, c.id from assignments a join courses c on c.id = a.course_id
           where a.course_id = any($1::uuid[]) and a.status = 'draft'
          union all
          select 'quiz', z.title, c.code, c.id from quizzes z join courses c on c.id = z.course_id
           where z.course_id = any($1::uuid[]) and z.status = 'draft'
        ) d order by code, kind, title limit 8`, [ids]);
      const [n] = await q(`
        select (select count(distinct e.student_id) from enrolments e where e.course_id = any($1::uuid[]))::int as students,
               (select count(*) from quizzes z where z.course_id = any($1::uuid[]) and z.status = 'published'
                  and z.opens_at <= now() and z.closes_at > now())::int as quizzes_open`, [ids]);
      return {
        role: 'tutor', courses, to_mark: toMark, upcoming, drafts,
        summary: { courses: courses.length, students: n.students, to_mark: toMark.reduce((t, a) => t + a.waiting, 0), quizzes_open: n.quizzes_open },
      };
    }
    // A student: only courses they are enrolled in, and only published work.
    const courses = await q(`
      select c.id, c.code, c.name, c.trimester,
             coalesce((select string_agg(t.full_name, ', ') from course_instructors ci
                       join profiles t on t.id = ci.instructor_id where ci.course_id = c.id), '') as tutors,
             (select count(*) from materials m where m.course_id = c.id and m.is_published)::int as files,
             (select count(*) from tutorials t where t.course_id = c.id and t.status = 'published')::int as tutorials,
             (select count(*) from tutorial_progress p join tutorials t on t.id = p.tutorial_id
               where t.course_id = c.id and t.status = 'published' and p.student_id = $1 and p.status = 'complete')::int as tutorials_done,
             (select json_build_object('title', a.title, 'due_at', a.due_at) from assignments a
               where a.course_id = c.id and a.status = 'published' and a.due_at > now()
                 and not exists (select 1 from submissions x where x.assignment_id = a.id and x.student_id = $1)
               order by a.due_at limit 1) as next_due
        from courses c join enrolments e on e.course_id = c.id and e.student_id = $1
       where not c.is_archived order by c.code`, [me]);
    const ids = courses.map(c => c.id);
    const upcoming = await q(`
      select * from (
        select 'assignment' as kind, a.id, a.title, a.due_at as at, null::timestamptz as opens_at, c.code, c.id as course_id
          from assignments a join courses c on c.id = a.course_id
         where a.course_id = any($2::uuid[]) and a.status = 'published'
           and a.due_at > now() - interval '7 days' and a.due_at < now() + interval '14 days'
           and not exists (select 1 from submissions x where x.assignment_id = a.id and x.student_id = $1)
        union all
        select 'quiz', z.id, z.title, z.closes_at, z.opens_at, c.code, c.id
          from quizzes z join courses c on c.id = z.course_id
         where z.course_id = any($2::uuid[]) and z.status = 'published'
           and z.closes_at > now() and z.opens_at < now() + interval '14 days'
           and not exists (select 1 from quiz_attempts x where x.quiz_id = z.id and x.student_id = $1 and x.submitted_at is not null)
      ) u order by at limit 12`, [me, ids]);
    const newFiles = await q(`
      select m.id, m.title, m.link_url, m.file_name, m.created_at, c.code, c.id as course_id
        from materials m join courses c on c.id = m.course_id
       where m.course_id = any($1::uuid[]) and m.is_published and m.created_at > now() - interval '14 days'
       order by m.created_at desc limit 6`, [ids]);
    const marks = await q(`
      select * from (
        select a.title, a.total_points, k.mark, k.marked_at, c.code
          from marks k join assignments a on a.id = k.assignment_id join courses c on c.id = a.course_id
         where k.student_id = $1 and k.released and a.course_id = any($2::uuid[])
        union all
        select z.title, max(x.max_score), max(x.score), max(x.submitted_at), c.code
          from quiz_attempts x join quizzes z on z.id = x.quiz_id join courses c on c.id = z.course_id
         where x.student_id = $1 and x.submitted_at is not null and z.course_id = any($2::uuid[])
         group by z.id, z.title, c.code
      ) m order by marked_at desc nulls last limit 5`, [me, ids]);
    const week = Date.now() + 7 * 864e5;
    return {
      role: 'student', courses, upcoming, new_files: newFiles, marks,
      summary: {
        courses: courses.length,
        due_this_week: upcoming.filter(u => new Date(u.at).getTime() < week).length,
        new_files: newFiles.length,
      },
    };
  });
  return send(res, 200, out);
};

// ----- Step 6: tutorials -----
// Tutors (for their own courses) and the admin write tutorials made of steps. Students work through
// published ones step by step. Everything runs as the signed-in person, so the database's rules decide
// who may see or change what (students never see drafts, tutors only touch their own courses).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_STEPS = 40;
const isId = v => UUID_RE.test(String(v || ''));

// The signed-in person for the panel this request came from. The admin must have entered their 6-digit code.
async function personFor(req, res, panel) {
  if (panel === 'admin') return requireAdmin(req, res);
  const s = await getSession(req, 'site');
  if (!s) { send(res, 401, { error: 'Please sign in.', go: '/' }, [clearCookie('site')]); return null; }
  if (nextStep(s, 'site') !== 'home') { send(res, 403, { error: 'Please finish signing in first.', go: '/' }); return null; }
  return s;
}

// A picture link must be a normal https web address.
function cleanImage(v) {
  const t = text(v, 1000);
  if (!t) return null;
  let u; try { u = new URL(t); } catch { return { error: 'A picture link must be a full web address starting with https://' }; }
  if (u.protocol !== 'https:') return { error: 'A picture link must start with https://' };
  return u.href;
}
// A video link must be YouTube or Vimeo. It is stored as the safe "embed" address that plays inside the page.
function cleanVideo(v) {
  const t = text(v, 1000);
  if (!t) return null;
  let u; try { u = new URL(t); } catch { return { error: 'A video link must be a full YouTube or Vimeo web address.' }; }
  const host = u.hostname.replace(/^(www\.|m\.)/, '');
  let yt = null;
  if (host === 'youtu.be') yt = u.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    yt = u.searchParams.get('v') || (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/) || [])[1];
  }
  if (yt && /^[A-Za-z0-9_-]{11}$/.test(yt)) return `https://www.youtube-nocookie.com/embed/${yt}`;
  const vm = host === 'vimeo.com' ? u.pathname.match(/^\/(\d{5,12})(?:\/|$)/) : host === 'player.vimeo.com' ? u.pathname.match(/^\/video\/(\d{5,12})(?:\/|$)/) : null;
  if (vm) return `https://player.vimeo.com/video/${vm[1]}`;
  return { error: 'Videos can come from YouTube or Vimeo. Please paste the video’s web address.' };
}

// Checks a tutorial from the editor and returns it tidied up, or a plain message saying what to fix.
function cleanTutorial(b) {
  const t = {
    title: text(b.title, 200), summary: text(b.summary, 1000) || null,
    week_number: b.week_number === '' || b.week_number == null ? null : Number(b.week_number),
    status: b.status === 'published' ? 'published' : 'draft',
  };
  if (!t.title) return { error: 'Please give the tutorial a title.' };
  if (t.week_number !== null && !(Number.isInteger(t.week_number) && t.week_number >= 1 && t.week_number <= 24)) return { error: 'The week must be a number from 1 to 24.' };
  const list = Array.isArray(b.steps) ? b.steps : [];
  if (list.length > MAX_STEPS) return { error: `A tutorial can have up to ${MAX_STEPS} steps. Please split it into two tutorials.` };
  if (t.status === 'published' && !list.length) return { error: 'Add at least one step before you publish.' };
  t.steps = [];
  for (const [i, x] of list.entries()) {
    const n = i + 1;
    const st = {
      id: isId(x?.id) ? x.id : null,
      step_type: x?.step_type === 'activity' ? 'activity' : 'lesson',
      title: text(x?.title, 200), content: text(x?.content, 20000) || null,
      activity_prompt: text(x?.activity_prompt, 2000) || null,
    };
    if (!st.title) return { error: `Step ${n} needs a title.` };
    if (st.step_type === 'activity' && !st.activity_prompt) return { error: `Step ${n} is an activity, so it needs a question for students to answer.` };
    if (st.step_type === 'lesson' && !st.content) return { error: `Step ${n} is a lesson, so it needs something for students to read.` };
    if (st.step_type === 'lesson') st.activity_prompt = null;
    const img = cleanImage(x?.image_url); if (img?.error) return { error: `Step ${n}: ${img.error}` };
    const vid = cleanVideo(x?.video_url); if (vid?.error) return { error: `Step ${n}: ${vid.error}` };
    st.image_url = img; st.video_url = vid;
    t.steps.push(st);
  }
  return t;
}

// Is this person staff (the admin, or a tutor of the course) for a course? Read through the rules.
async function staffFor(q, s, courseId) {
  if (s.role === 'admin') return true;
  if (s.role !== 'instructor') return false;
  return (await q('select 1 from course_instructors where course_id = $1 and instructor_id = $2', [courseId, s.user_id])).length > 0;
}

const tutorialRoutes = {
  // The tutorials in one course. Students get their own progress; staff get how the class is doing.
  'GET /api/tutorials': async (req, res, url, s) => {
    const courseId = url.searchParams.get('course_id');
    if (!isId(courseId)) return send(res, 404, { error: 'This course isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [course] = await q('select id, code, name, is_archived from courses where id = $1', [courseId]);
      if (!course) return null;
      const staff = await staffFor(q, s, course.id);
      const tutorials = await q(`
        select t.id, t.title, t.summary, t.week_number, t.status, t.published_at, t.updated_at,
               (select count(*) from tutorial_steps st where st.tutorial_id = t.id)::int as steps,
               (select count(*) from tutorial_progress p where p.tutorial_id = t.id and p.status = 'complete')::int as done,
               (select count(*) from tutorial_progress p where p.tutorial_id = t.id and p.status <> 'complete')::int as started,
               mine.status as my_status, mine.last_step_position as my_step
          from tutorials t
          left join tutorial_progress mine on mine.tutorial_id = t.id and mine.student_id = $2
         where t.course_id = $1
         order by t.week_number nulls last, t.created_at`, [course.id, s.user_id]);
      const [{ n }] = staff ? await q('select count(*)::int as n from enrolments where course_id = $1', [course.id]) : [{ n: null }];
      return {
        course, staff, class_size: n,
        tutorials: tutorials.map(t => (staff
          ? { ...t, my_status: undefined, my_step: undefined }
          : { ...t, done: undefined, started: undefined })),
      };
    });
    if (!out) return send(res, 404, { error: 'This course isn’t available to you.' });
    return send(res, 200, out);
  },

  // One tutorial with all its steps. Students also get where they are up to and their latest answers.
  'GET /api/tutorial': async (req, res, url, s) => {
    const id = url.searchParams.get('id');
    if (!isId(id)) return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [t] = await q(`select t.id, t.course_id, t.title, t.summary, t.week_number, t.status, t.published_at, t.updated_at,
                                  c.code, c.name as course_name
                             from tutorials t join courses c on c.id = t.course_id where t.id = $1`, [id]);
      if (!t) return null;
      const steps = await q(`select id, position, step_type, title, content, image_url, video_url, activity_prompt
                               from tutorial_steps where tutorial_id = $1 order by position`, [id]);
      const staff = await staffFor(q, s, t.course_id);
      if (staff) return { tutorial: t, steps, staff };
      const [progress] = await q('select status, last_step_position, completed_at from tutorial_progress where tutorial_id = $1 and student_id = $2', [id, s.user_id]);
      const answers = await q(`select distinct on (r.step_id) r.step_id, r.response_text, r.submitted_at
                                 from tutorial_responses r join tutorial_steps st on st.id = r.step_id
                                where st.tutorial_id = $1 and r.student_id = $2
                                order by r.step_id, r.submitted_at desc`, [id, s.user_id]);
      return { tutorial: t, steps, staff, progress: progress || null, answers };
    });
    if (!out) return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    return send(res, 200, out);
  },

  // Staff only: create or update a tutorial and all its steps in one go. Steps keep their answers
  // unless they are removed. If anything is refused, nothing is saved.
  'POST /api/tutorial/save': async (req, res, url, s) => {
    const b = await readJson(req, 1_200_000);
    const t = cleanTutorial(b);
    if (t.error) return send(res, 400, { error: t.error });
    const id = b.id ? (isId(b.id) ? b.id : 'bad') : null;
    if (id === 'bad') return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    if (!id && !isId(b.course_id)) return send(res, 404, { error: 'This course isn’t available to you.' });
    const out = await asUser(s, async q => {
      let row;
      if (id) {
        [row] = await q(`update tutorials set title = $2, summary = $3, week_number = $4, status = $5
                          where id = $1 returning id, course_id, status`, [id, t.title, t.summary, t.week_number, t.status]);
        if (!row) return null;
      } else {
        const [course] = await q('select id from courses where id = $1', [b.course_id]);
        if (!course || !(await staffFor(q, s, course.id))) return null;
        [row] = await q(`insert into tutorials (course_id, title, summary, week_number, status) values ($1,$2,$3,$4,$5)
                         returning id, course_id, status`, [course.id, t.title, t.summary, t.week_number, t.status]);
      }
      const have = new Set((await q('select id from tutorial_steps where tutorial_id = $1', [row.id])).map(x => x.id));
      const keep = new Set(t.steps.filter(x => x.id && have.has(x.id)).map(x => x.id));
      const gone = [...have].filter(x => !keep.has(x));
      if (gone.length) await q('delete from tutorial_steps where id = any($1::uuid[])', [gone]);
      for (const [i, st] of t.steps.entries()) {
        const vals = [i + 1, st.step_type, st.title, st.content, st.image_url, st.video_url, st.activity_prompt];
        if (st.id && keep.has(st.id)) {
          await q(`update tutorial_steps set position = $1, step_type = $2, title = $3, content = $4, image_url = $5, video_url = $6,
                          activity_prompt = $7 where id = $8`, [...vals, st.id]);
        } else {
          await q(`insert into tutorial_steps (position, step_type, title, content, image_url, video_url, activity_prompt, tutorial_id)
                   values ($1,$2,$3,$4,$5,$6,$7,$8)`, [...vals, row.id]);
        }
      }
      return { id: row.id, course_id: row.course_id, status: row.status, removed_steps: gone.length };
    });
    if (!out) return send(res, 404, { error: 'You can only write tutorials for courses you teach.' });
    return send(res, 200, out);
  },

  // Staff only: delete a tutorial, with its steps and the class's progress and answers.
  'POST /api/tutorial/remove': async (req, res, url, s) => {
    const { id } = await readJson(req);
    if (!isId(id)) return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    const [row] = await asUser(s, q => q('delete from tutorials where id = $1 returning id, course_id', [id]));
    if (!row) return send(res, 404, { error: 'This tutorial isn’t available to you, or it was already deleted.' });
    return send(res, 200, { ok: true, course_id: row.course_id });
  },

  // Students only: remember which step they are on, or that they finished. A finished tutorial stays finished.
  'POST /api/tutorial/progress': async (req, res, url, s) => {
    if (s.role !== 'student') return send(res, 403, { error: 'Only students save their progress. This is a preview.' });
    const { id, position, complete } = await readJson(req);
    if (!isId(id)) return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [t] = await q(`select t.id, (select count(*) from tutorial_steps st where st.tutorial_id = t.id)::int as steps
                             from tutorials t where t.id = $1 and t.status = 'published'`, [id]);
      if (!t || !t.steps) return null;
      const done = complete === true;
      const pos = done ? t.steps : Math.min(Math.max(1, Math.floor(Number(position)) || 1), t.steps);
      const [p] = await q(`
        insert into tutorial_progress (tutorial_id, student_id, last_step_position, status, completed_at)
        values ($1, $2, $3, $4::progress_status, case when $5 then now() end)
        on conflict (tutorial_id, student_id) do update
          set last_step_position = excluded.last_step_position,
              status = case when tutorial_progress.status = 'complete' or excluded.status = 'complete'
                            then 'complete'::progress_status else 'in_progress'::progress_status end,
              completed_at = coalesce(tutorial_progress.completed_at, excluded.completed_at)
        returning status, last_step_position, completed_at`, [id, s.user_id, pos, done ? 'complete' : 'in_progress', done]);
      return p;
    });
    if (!out) return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    return send(res, 200, out);
  },

  // Students only: save an answer to an activity step. Each save is kept with its time, the latest one counts.
  'POST /api/tutorial/answer': async (req, res, url, s) => {
    if (s.role !== 'student') return send(res, 403, { error: 'Only students can answer. This is a preview.' });
    const { step_id, text: answer } = await readJson(req);
    const body = text(answer, 5000);
    if (!body) return send(res, 400, { error: 'Please write your answer first.' });
    if (!isId(step_id)) return send(res, 404, { error: 'This activity isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [st] = await q(`select st.id from tutorial_steps st join tutorials t on t.id = st.tutorial_id
                             where st.id = $1 and st.step_type = 'activity' and t.status = 'published'`, [step_id]);
      if (!st) return null;
      const [r] = await q('insert into tutorial_responses (step_id, response_text) values ($1, $2) returning step_id, response_text, submitted_at', [st.id, body]);
      return r;
    });
    if (!out) return send(res, 404, { error: 'This activity isn’t available to you.' });
    return send(res, 200, out);
  },

  // Staff only: how each student in the class is doing, with their latest answer to each activity.
  'GET /api/tutorial/class': async (req, res, url, s) => {
    const id = url.searchParams.get('id');
    if (!isId(id)) return send(res, 404, { error: 'This tutorial isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [t] = await q('select id, course_id, (select count(*) from tutorial_steps st where st.tutorial_id = tutorials.id)::int as steps from tutorials where id = $1', [id]);
      if (!t || !(await staffFor(q, s, t.course_id))) return null;
      const students = await q(`
        select p.id, p.full_name, p.student_number, tp.status, tp.last_step_position, tp.completed_at, tp.updated_at
          from enrolments e join profiles p on p.id = e.student_id
          left join tutorial_progress tp on tp.tutorial_id = $1 and tp.student_id = e.student_id
         where e.course_id = $2 order by lower(p.full_name)`, [id, t.course_id]);
      const activities = await q(`select id, position, title, activity_prompt from tutorial_steps
                                   where tutorial_id = $1 and step_type = 'activity' order by position`, [id]);
      const answers = await q(`select distinct on (r.step_id, r.student_id) r.step_id, r.student_id, r.response_text, r.submitted_at
                                 from tutorial_responses r join tutorial_steps st on st.id = r.step_id
                                where st.tutorial_id = $1 order by r.step_id, r.student_id, r.submitted_at desc`, [id]);
      return { steps: t.steps, students, activities, answers };
    });
    if (!out) return send(res, 404, { error: 'You can only see the class for tutorials in courses you teach.' });
    return send(res, 200, out);
  },
};
for (const [k, fn] of Object.entries(tutorialRoutes)) {
  routes[k] = async (req, res, url) => {
    const s = await personFor(req, res, panelOf(url.searchParams.get('panel')));
    if (!s) return;
    try { return await fn(req, res, url, s); } catch (e) { return dbError(res, e); }
  };
}

// ----- Step 7: assignments -----
// Tutors (for their own courses) and the admin set assignments with a brief, a due date and total marks.
// Students hand in a link to their work (Google Drive, OneDrive, GitHub and so on). They can hand in again:
// every link is kept and the newest one counts. Tutors mark, write feedback and release marks when ready.
// Everything runs as the signed-in person, so the database's rules decide who sees or changes what.
const MAX_POINTS = 1000;

// Checks an assignment from the editor and returns it tidied up, or a plain message saying what to fix.
function cleanAssignment(b) {
  const a = {
    title: text(b.title, 200), brief: text(b.brief, 20000),
    total_points: Number(b.total_points),
    status: b.status === 'published' ? 'published' : 'draft',
  };
  if (!a.title) return { error: 'Please give the assignment a title.' };
  if (!(Number.isInteger(a.total_points) && a.total_points >= 1 && a.total_points <= MAX_POINTS)) return { error: `Total marks must be a whole number from 1 to ${MAX_POINTS}.` };
  const due = new Date(String(b.due_at || ''));
  if (Number.isNaN(due.getTime())) return { error: 'Please choose the due date and time.' };
  if (due.getUTCFullYear() < 2020 || due.getUTCFullYear() > 2100) return { error: 'Please check the due date. The year looks wrong.' };
  a.due_at = due.toISOString();
  if (a.status === 'published' && !a.brief) return { error: 'Please write the brief before you publish, so students know what to do.' };
  return a;
}

// A link to a student's work must be a normal https web address.
function cleanWorkLink(v) {
  const t = text(v, 1000);
  if (!t) return { error: 'Please paste the link to your work.' };
  let u; try { u = new URL(t); } catch { return { error: 'That doesn’t look like a web link. Please copy the full address, starting with https://' }; }
  if (u.protocol !== 'https:') return { error: 'The link must start with https://' };
  if (!u.hostname.includes('.')) return { error: 'That doesn’t look like a web link. Please copy the full address.' };
  return { url: u.href };
}

// A mark: blank clears it, otherwise 0 up to the assignment's total, to two decimal places.
function cleanMark(v, total) {
  if (v === '' || v === null || v === undefined) return { clear: true };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return { error: 'A mark must be a number of 0 or more.' };
  if (n > total) return { error: `The mark can’t be more than the total of ${total}.` };
  if (Math.round(n * 100) !== n * 100) return { error: 'Please use at most two decimal places.' };
  return { mark: n };
}

const assignmentRoutes = {
  // The assignments in one course. Students get their own hand-in and released mark; staff get class counts.
  'GET /api/assignments': async (req, res, url, s) => {
    const courseId = url.searchParams.get('course_id');
    if (!isId(courseId)) return send(res, 404, { error: 'This course isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [course] = await q('select id, code, name, is_archived from courses where id = $1', [courseId]);
      if (!course) return null;
      const staff = await staffFor(q, s, course.id);
      if (staff) {
        const assignments = await q(`
          select a.id, a.title, a.total_points, a.due_at, a.status, a.published_at, a.updated_at,
                 (select count(distinct x.student_id) from submissions x where x.assignment_id = a.id)::int as handed_in,
                 (select count(*) from marks k where k.assignment_id = a.id)::int as marked,
                 (select count(*) from marks k where k.assignment_id = a.id and not k.released)::int as held
            from assignments a where a.course_id = $1 order by a.due_at, a.created_at`, [course.id]);
        const [{ n }] = await q('select count(*)::int as n from enrolments where course_id = $1', [course.id]);
        return { course, staff, class_size: n, assignments };
      }
      const assignments = await q(`
        select a.id, a.title, a.total_points, a.due_at,
               (select max(x.submitted_at) from submissions x where x.assignment_id = a.id and x.student_id = $2) as handed_in_at,
               k.mark, k.released
          from assignments a left join marks k on k.assignment_id = a.id and k.student_id = $2
         where a.course_id = $1 and a.status = 'published' order by a.due_at, a.created_at`, [course.id, s.user_id]);
      return { course, staff, assignments: assignments.map(a => ({ ...a, mark: a.released ? a.mark : null, released: undefined })) };
    });
    if (!out) return send(res, 404, { error: 'This course isn’t available to you.' });
    return send(res, 200, out);
  },

  // One assignment. Students also get every link they handed in (newest first) and their mark once released.
  'GET /api/assignment': async (req, res, url, s) => {
    const id = url.searchParams.get('id');
    if (!isId(id)) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [a] = await q(`select a.id, a.course_id, a.title, a.brief, a.total_points, a.due_at, a.status, a.published_at, a.updated_at,
                                  c.code, c.name as course_name, c.is_archived
                             from assignments a join courses c on c.id = a.course_id where a.id = $1`, [id]);
      if (!a) return null;
      const staff = await staffFor(q, s, a.course_id);
      if (staff) return { assignment: a, staff };
      const submissions = await q('select id, url, submitted_at from submissions where assignment_id = $1 and student_id = $2 order by submitted_at desc', [id, s.user_id]);
      // The rules only return a mark to its student once it is released.
      const [mark] = await q('select mark, feedback, marked_at from marks where assignment_id = $1 and student_id = $2', [id, s.user_id]);
      return { assignment: a, staff, submissions, mark: mark || null };
    });
    if (!out) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    return send(res, 200, out);
  },

  // Staff only: create or update an assignment.
  'POST /api/assignment/save': async (req, res, url, s) => {
    const b = await readJson(req, 200_000);
    const a = cleanAssignment(b);
    if (a.error) return send(res, 400, { error: a.error });
    const id = b.id ? (isId(b.id) ? b.id : 'bad') : null;
    if (id === 'bad') return send(res, 404, { error: 'This assignment isn’t available to you.' });
    if (!id && !isId(b.course_id)) return send(res, 404, { error: 'This course isn’t available to you.' });
    const out = await asUser(s, async q => {
      if (id) {
        const [{ top }] = await q('select coalesce(max(mark), 0)::float as top from marks where assignment_id = $1', [id]);
        if (top > a.total_points) return { error: `A student already has ${top} marks for this, so the total can’t be less than ${top}.` };
        const [row] = await q(`update assignments set title = $2, brief = $3, total_points = $4, due_at = $5, status = $6
                                where id = $1 returning id, course_id, status`, [id, a.title, a.brief, a.total_points, a.due_at, a.status]);
        return row || null;
      }
      const [course] = await q('select id from courses where id = $1', [b.course_id]);
      if (!course || !(await staffFor(q, s, course.id))) return null;
      const [row] = await q(`insert into assignments (course_id, title, brief, total_points, due_at, status) values ($1,$2,$3,$4,$5,$6)
                             returning id, course_id, status`, [course.id, a.title, a.brief, a.total_points, a.due_at, a.status]);
      return row;
    });
    if (!out) return send(res, 404, { error: 'You can only set assignments for courses you teach.' });
    if (out.error) return send(res, 400, { error: out.error });
    return send(res, 200, out);
  },

  // Staff only: delete an assignment, with every hand-in and mark for it.
  'POST /api/assignment/remove': async (req, res, url, s) => {
    const { id } = await readJson(req);
    if (!isId(id)) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    const [row] = await asUser(s, q => q('delete from assignments where id = $1 returning id, course_id', [id]));
    if (!row) return send(res, 404, { error: 'This assignment isn’t available to you, or it was already deleted.' });
    return send(res, 200, { ok: true, course_id: row.course_id });
  },

  // Students only: hand in a link. Every link is kept with its time; the newest one counts.
  'POST /api/assignment/submit': async (req, res, url, s) => {
    if (s.role !== 'student') return send(res, 403, { error: 'Only students hand in work. This is a preview.' });
    const { id, url: link } = await readJson(req);
    const w = cleanWorkLink(link);
    if (w.error) return send(res, 400, { error: w.error });
    if (!isId(id)) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [a] = await q(`select a.id, a.due_at from assignments a join courses c on c.id = a.course_id
                            where a.id = $1 and a.status = 'published' and not c.is_archived`, [id]);
      if (!a) return null;
      const [x] = await q('insert into submissions (assignment_id, url) values ($1, $2) returning id, url, submitted_at', [a.id, w.url]);
      return { ...x, late: new Date(x.submitted_at) > new Date(a.due_at) };
    });
    if (!out) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    return send(res, 200, out);
  },

  // Staff only: every student in the class with their newest link, how many times they handed in, and their mark.
  'GET /api/assignment/class': async (req, res, url, s) => {
    const id = url.searchParams.get('id');
    if (!isId(id)) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [a] = await q('select id, course_id, total_points, due_at from assignments where id = $1', [id]);
      if (!a || !(await staffFor(q, s, a.course_id))) return null;
      const students = await q(`
        select p.id, p.full_name, p.email, p.student_number,
               last.url, last.submitted_at, (last.submitted_at > $3) as late,
               (select count(*) from submissions x where x.assignment_id = $1 and x.student_id = p.id)::int as times,
               k.mark, k.feedback, k.released, k.marked_at, m.full_name as marked_by,
               (k.marked_at is not null and last.submitted_at > k.marked_at) as newer_than_mark
          from enrolments e join profiles p on p.id = e.student_id
          left join lateral (select url, submitted_at from submissions x where x.assignment_id = $1 and x.student_id = p.id
                              order by submitted_at desc limit 1) last on true
          left join marks k on k.assignment_id = $1 and k.student_id = p.id
          left join profiles m on m.id = k.marked_by
         where e.course_id = $2 order by lower(p.full_name)`, [id, a.course_id, a.due_at]);
      // Marks for people who have since left the class are still shown, so nothing is lost.
      const left = await q(`select p.id, p.full_name, p.email, p.student_number, k.mark, k.feedback, k.released, k.marked_at
                              from marks k join profiles p on p.id = k.student_id
                             where k.assignment_id = $1 and not exists (select 1 from enrolments e where e.course_id = $2 and e.student_id = k.student_id)`, [id, a.course_id]);
      return { total_points: a.total_points, due_at: a.due_at, students, left };
    });
    if (!out) return send(res, 404, { error: 'You can only see hand-ins for assignments in courses you teach.' });
    return send(res, 200, out);
  },

  // Staff only: save (or clear) one student's mark and feedback. A new mark stays hidden until released;
  // a mark that was already released stays released when it is changed.
  'POST /api/assignment/mark': async (req, res, url, s) => {
    const b = await readJson(req, 50_000);
    if (!isId(b.id) || !isId(b.student_id)) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [a] = await q('select id, course_id, total_points from assignments where id = $1', [b.id]);
      if (!a || !(await staffFor(q, s, a.course_id))) return null;
      const m = cleanMark(b.mark, a.total_points);
      if (m.error) return { error: m.error };
      if (m.clear) { await q('delete from marks where assignment_id = $1 and student_id = $2', [a.id, b.student_id]); return { cleared: true }; }
      const [inClass] = await q('select 1 from enrolments where course_id = $1 and student_id = $2', [a.course_id, b.student_id]);
      const [had] = await q('select 1 from marks where assignment_id = $1 and student_id = $2', [a.id, b.student_id]);
      if (!inClass && !had) return { error: 'That student isn’t in this class.' };
      const [k] = await q(`insert into marks (assignment_id, student_id, mark, feedback, released) values ($1, $2, $3, $4, false)
                           on conflict (assignment_id, student_id) do update set mark = excluded.mark, feedback = excluded.feedback
                           returning mark, feedback, released, marked_at`, [a.id, b.student_id, m.mark, text(b.feedback, 5000) || null]);
      return k;
    });
    if (!out) return send(res, 404, { error: 'You can only mark assignments in courses you teach.' });
    if (out.error) return send(res, 400, { error: out.error });
    return send(res, 200, out);
  },

  // Staff only: show every saved mark for this assignment to students, or hide them all again.
  'POST /api/assignment/release': async (req, res, url, s) => {
    const { id, released } = await readJson(req);
    if (!isId(id)) return send(res, 404, { error: 'This assignment isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [a] = await q('select id, course_id from assignments where id = $1', [id]);
      if (!a || !(await staffFor(q, s, a.course_id))) return null;
      const rows = await q('update marks set released = $2 where assignment_id = $1 and released <> $2 returning student_id', [a.id, released === true]);
      return { changed: rows.length, released: released === true };
    });
    if (!out) return send(res, 404, { error: 'You can only release marks for assignments in courses you teach.' });
    return send(res, 200, out);
  },
};
for (const [k, fn] of Object.entries(assignmentRoutes)) {
  routes[k] = async (req, res, url) => {
    const s = await personFor(req, res, panelOf(url.searchParams.get('panel')));
    if (!s) return;
    try { return await fn(req, res, url, s); } catch (e) { return dbError(res, e); }
  };
}

// ----- Step 8: quizzes and the gradebook -----
// Tutors (for their own courses) and the admin write multiple-choice quizzes with open and close times and an
// optional time limit. Each question has 2 to 4 answers and is worth 1 mark. Students get one try (a tutor can
// allow another) and the best try counts. Starting, saving answers and finishing happen in database functions,
// so a score can't be faked and the right answers stay hidden from students until the quiz closes.
const MAX_QUESTIONS = 100;

function cleanQuiz(b) {
  const z = {
    title: text(b.title, 200), instructions: text(b.instructions, 5000),
    status: b.status === 'published' ? 'published' : 'draft',
    time_limit_minutes: b.time_limit_minutes === '' || b.time_limit_minutes == null || Number(b.time_limit_minutes) === 0 ? null : Number(b.time_limit_minutes),
  };
  if (!z.title) return { error: 'Please give the quiz a title.' };
  const opens = new Date(String(b.opens_at || '')), closes = new Date(String(b.closes_at || ''));
  if (Number.isNaN(opens.getTime())) return { error: 'Please choose when the quiz opens.' };
  if (Number.isNaN(closes.getTime())) return { error: 'Please choose when the quiz closes.' };
  for (const d of [opens, closes]) if (d.getUTCFullYear() < 2020 || d.getUTCFullYear() > 2100) return { error: 'Please check the dates. The year looks wrong.' };
  if (closes <= opens) return { error: 'The quiz must close after it opens.' };
  z.opens_at = opens.toISOString(); z.closes_at = closes.toISOString();
  if (z.time_limit_minutes !== null && !(Number.isInteger(z.time_limit_minutes) && z.time_limit_minutes >= 1 && z.time_limit_minutes <= 300))
    return { error: 'The time limit must be a whole number of minutes from 1 to 300, or blank for no limit.' };
  if (b.questions === undefined) { z.questions = null; return z; } // details only (questions are locked)
  const list = Array.isArray(b.questions) ? b.questions : [];
  if (list.length > MAX_QUESTIONS) return { error: `A quiz can have up to ${MAX_QUESTIONS} questions.` };
  if (z.status === 'published' && !list.length) return { error: 'Add at least one question before you publish.' };
  z.questions = [];
  for (const [i, x] of list.entries()) {
    const n = i + 1;
    const prompt = text(x?.prompt, 2000);
    if (!prompt) return { error: `Question ${n} needs a question.` };
    const options = (Array.isArray(x?.options) ? x.options : []).map(o => text(typeof o === 'string' ? o : o?.text, 500));
    if (options.length < 2 || options.length > 4) return { error: `Question ${n} needs 2, 3 or 4 answers to choose from.` };
    const blank = options.findIndex(o => !o);
    if (blank >= 0) return { error: `Question ${n}: answer ${'ABCD'[blank]} is empty. Fill it in or remove it.` };
    if (new Set(options.map(o => o.toLowerCase())).size !== options.length) return { error: `Question ${n} has the same answer twice.` };
    const correct = Number(x?.correct);
    if (!(Number.isInteger(correct) && correct >= 0 && correct < options.length)) return { error: `Question ${n}: please tick the right answer.` };
    z.questions.push({ prompt, options, correct });
  }
  return z;
}

// Where a quiz stands right now.
const quizState = z => (new Date(z.opens_at) > Date.now() ? 'upcoming' : new Date(z.closes_at) <= Date.now() ? 'closed' : 'open');

// A running try for its student: the questions and answers to choose from (never the right answers), what they
// saved so far and when time runs out.
async function runningAttempt(q, att) {
  const [a] = await q('select id, quiz_id, attempt_number, started_at, private.attempt_deadline(id) as deadline from quiz_attempts where id = $1', [att]);
  const questions = await q(`select qq.id, qq.position, qq.prompt,
                                    coalesce((select json_agg(json_build_object('id', o.id, 'text', o.option_text) order by o.position)
                                                from quiz_options o where o.question_id = qq.id), '[]') as options
                               from quiz_questions qq where qq.quiz_id = $1 order by qq.position`, [a.quiz_id]);
  const saved = await q('select question_id, selected_option_id from quiz_attempt_answers where attempt_id = $1', [att]);
  return { ...a, now: new Date().toISOString(), questions, answers: Object.fromEntries(saved.map(x => [x.question_id, x.selected_option_id])) };
}

const quizRoutes = {
  // The quizzes in one course. Students get where they stand on each; staff get how the class is doing.
  'GET /api/quizzes': async (req, res, url, s) => {
    const courseId = url.searchParams.get('course_id');
    if (!isId(courseId)) return send(res, 404, { error: 'This course isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [course] = await q('select id, code, name, is_archived from courses where id = $1', [courseId]);
      if (!course) return null;
      await q('select private.finish_overdue_quizzes($1)', [course.id]);
      const staff = await staffFor(q, s, course.id);
      if (staff) {
        const quizzes = await q(`
          select z.id, z.title, z.opens_at, z.closes_at, z.time_limit_minutes, z.status,
                 (select count(*) from quiz_questions qq where qq.quiz_id = z.id)::int as questions,
                 (select count(distinct a.student_id) from quiz_attempts a where a.quiz_id = z.id and a.submitted_at is not null)::int as finished,
                 (select count(*) from quiz_attempts a where a.quiz_id = z.id and a.submitted_at is null)::int as in_progress,
                 (select round(avg(b.pct))::int from (select max(a.score * 100.0 / nullif(a.max_score, 0)) as pct from quiz_attempts a
                    where a.quiz_id = z.id and a.submitted_at is not null group by a.student_id) b) as average
            from quizzes z where z.course_id = $1 order by z.opens_at, z.created_at`, [course.id]);
        const [{ n }] = await q('select count(*)::int as n from enrolments where course_id = $1', [course.id]);
        return { course, staff, class_size: n, quizzes };
      }
      const quizzes = await q(`
        select z.id, z.title, z.opens_at, z.closes_at, z.time_limit_minutes,
               (select count(*) from quiz_attempts a where a.quiz_id = z.id and a.student_id = $2 and a.submitted_at is not null)::int as tries,
               exists (select 1 from quiz_attempts a where a.quiz_id = z.id and a.student_id = $2 and a.submitted_at is null) as running,
               exists (select 1 from quiz_retakes r where r.quiz_id = z.id and r.student_id = $2 and r.used_at is null) as retake,
               b.score, b.max_score
          from quizzes z
          left join lateral (select a.score, a.max_score from quiz_attempts a where a.quiz_id = z.id and a.student_id = $2 and a.submitted_at is not null
                              order by a.score * 1.0 / nullif(a.max_score, 0) desc nulls last, a.submitted_at limit 1) b on true
         where z.course_id = $1 and z.status = 'published' order by z.opens_at, z.created_at`, [course.id, s.user_id]);
      return { course, staff, quizzes };
    });
    if (!out) return send(res, 404, { error: 'This course isn’t available to you.' });
    out.now = new Date().toISOString();
    return send(res, 200, out);
  },

  // One quiz. Staff get every question with its right answer. Students get their tries, the questions while
  // a try is running, and a review with the right answers once the quiz has closed.
  'GET /api/quiz': async (req, res, url, s) => {
    const id = url.searchParams.get('id');
    if (!isId(id)) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [z0] = await q('select course_id from quizzes where id = $1', [id]);
      if (!z0) return null;
      await q('select private.finish_overdue_quizzes($1)', [z0.course_id]);
      const [z] = await q(`select z.id, z.course_id, z.title, z.instructions, z.opens_at, z.closes_at, z.time_limit_minutes, z.status,
                                  z.published_at, z.updated_at, c.code, c.name as course_name, c.is_archived
                             from quizzes z join courses c on c.id = z.course_id where z.id = $1`, [id]);
      const staff = await staffFor(q, s, z.course_id);
      if (staff) {
        const questions = await q(`
          select qq.id, qq.position, qq.prompt, k.correct_option_id,
                 coalesce((select json_agg(json_build_object('id', o.id, 'text', o.option_text) order by o.position)
                             from quiz_options o where o.question_id = qq.id), '[]') as options
            from quiz_questions qq left join quiz_answer_keys k on k.question_id = qq.id
           where qq.quiz_id = $1 order by qq.position`, [id]);
        const [{ n }] = await q('select count(*)::int as n from quiz_attempts where quiz_id = $1', [id]);
        return { quiz: z, staff, questions, locked: n > 0, attempts: n };
      }
      const [{ n: count }] = await q('select count(*)::int as n from quiz_questions where quiz_id = $1', [id]); // 0 until the quiz opens
      const attempts = await q(`select id, attempt_number, started_at, submitted_at, score, max_score from quiz_attempts
                                 where quiz_id = $1 and student_id = $2 order by attempt_number`, [id, s.user_id]);
      const [{ retake }] = await q('select exists (select 1 from quiz_retakes where quiz_id = $1 and student_id = $2 and used_at is null) as retake', [id, s.user_id]);
      const open = attempts.find(a => !a.submitted_at);
      const done = attempts.filter(a => a.submitted_at);
      let review = null;
      if (done.length && new Date(z.closes_at) <= Date.now()) {
        const best = done.reduce((x, y) => (y.score / (y.max_score || 1) > x.score / (x.max_score || 1) ? y : x));
        const keys = Object.fromEntries((await q('select question_id, correct_option_id from private.quiz_review($1)', [best.id])).map(k => [k.question_id, k.correct_option_id]));
        const chosen = Object.fromEntries((await q('select question_id, selected_option_id from quiz_attempt_answers where attempt_id = $1', [best.id])).map(k => [k.question_id, k.selected_option_id]));
        const questions = await q(`select qq.id, qq.position, qq.prompt,
                                          coalesce((select json_agg(json_build_object('id', o.id, 'text', o.option_text) order by o.position)
                                                      from quiz_options o where o.question_id = qq.id), '[]') as options
                                     from quiz_questions qq where qq.quiz_id = $1 order by qq.position`, [id]);
        review = { attempt_number: best.attempt_number, questions: questions.map(x => ({ ...x, chosen: chosen[x.id] ?? null, correct: keys[x.id] ?? null })) };
      }
      return { quiz: { ...z, questions: count }, staff, attempts: done, retake, running: open ? await runningAttempt(q, open.id) : null, review };
    });
    if (!out) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    out.now = new Date().toISOString();
    return send(res, 200, out);
  },

  // Staff only: create or update a quiz. Once anyone has started it, only its details can change, not its questions.
  'POST /api/quiz/save': async (req, res, url, s) => {
    const b = await readJson(req, 1_000_000);
    const z = cleanQuiz(b);
    if (z.error) return send(res, 400, { error: z.error });
    const id = b.id ? (isId(b.id) ? b.id : 'bad') : null;
    if (id === 'bad') return send(res, 404, { error: 'This quiz isn’t available to you.' });
    if (!id && !isId(b.course_id)) return send(res, 404, { error: 'This course isn’t available to you.' });
    if (!id && !z.questions) return send(res, 400, { error: 'Please add the questions.' });
    const out = await asUser(s, async q => {
      let row;
      const vals = [z.title, z.instructions, z.opens_at, z.closes_at, z.time_limit_minutes, z.status];
      if (id) {
        const [{ n }] = await q('select count(*)::int as n from quiz_attempts where quiz_id = $1', [id]);
        if (n > 0 && z.questions) return { error: 'Students have already started this quiz, so its questions can’t change now. You can still change its title, instructions and times.' };
        if (z.status === 'published' && !z.questions) {
          const [{ c }] = await q('select count(*)::int as c from quiz_questions where quiz_id = $1', [id]);
          if (!c) return { error: 'Add at least one question before you publish.' };
        }
        [row] = await q(`update quizzes set title = $2, instructions = $3, opens_at = $4, closes_at = $5, time_limit_minutes = $6, status = $7
                          where id = $1 returning id, course_id, status`, [id, ...vals]);
        if (!row) return null;
      } else {
        const [course] = await q('select id from courses where id = $1', [b.course_id]);
        if (!course || !(await staffFor(q, s, course.id))) return null;
        [row] = await q(`insert into quizzes (course_id, title, instructions, opens_at, closes_at, time_limit_minutes, status)
                         values ($1,$2,$3,$4,$5,$6,$7) returning id, course_id, status`, [course.id, ...vals]);
      }
      if (z.questions) {
        // Nobody has started the quiz, so the questions can simply be written again from the editor.
        await q('delete from quiz_questions where quiz_id = $1', [row.id]);
        for (const [i, x] of z.questions.entries()) {
          const [qq] = await q('insert into quiz_questions (quiz_id, position, prompt) values ($1, $2, $3) returning id', [row.id, i + 1, x.prompt]);
          const opts = await q(`insert into quiz_options (question_id, position, option_text)
                                select $1, o.n, o.t from unnest($2::text[]) with ordinality as o(t, n) returning id, position`, [qq.id, x.options]);
          const right = opts.find(o => o.position === x.correct + 1);
          await q('insert into quiz_answer_keys (question_id, correct_option_id) values ($1, $2)', [qq.id, right.id]);
        }
      }
      return { id: row.id, course_id: row.course_id, status: row.status };
    });
    if (!out) return send(res, 404, { error: 'You can only write quizzes for courses you teach.' });
    if (out.error) return send(res, 400, { error: out.error });
    return send(res, 200, out);
  },

  // Staff only: delete a quiz with every try and score.
  'POST /api/quiz/remove': async (req, res, url, s) => {
    const { id } = await readJson(req);
    if (!isId(id)) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    const [row] = await asUser(s, q => q('delete from quizzes where id = $1 returning id, course_id', [id]));
    if (!row) return send(res, 404, { error: 'This quiz isn’t available to you, or it was already deleted.' });
    return send(res, 200, { ok: true, course_id: row.course_id });
  },

  // Students only: start the quiz (or carry on with the try already running).
  'POST /api/quiz/start': async (req, res, url, s) => {
    if (s.role !== 'student') return send(res, 403, { error: 'Only students take quizzes. This is a preview.' });
    const { id } = await readJson(req);
    if (!isId(id)) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [{ att }] = await q('select private.start_quiz_attempt($1) as att', [id]);
      return runningAttempt(q, att);
    });
    return send(res, 200, { running: out });
  },

  // Students only: save one answer as soon as it is picked, so nothing is lost if the page closes.
  'POST /api/quiz/answer': async (req, res, url, s) => {
    if (s.role !== 'student') return send(res, 403, { error: 'Only students take quizzes. This is a preview.' });
    const b = await readJson(req);
    if (!isId(b.attempt_id) || !isId(b.question_id) || !(b.option_id == null || isId(b.option_id))) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    await asUser(s, q => q('select private.save_quiz_answer($1, $2, $3)', [b.attempt_id, b.question_id, b.option_id ?? null]));
    return send(res, 200, { ok: true, saved_at: new Date().toISOString() });
  },

  // Students only: hand in the try. It is marked straight away and the score comes back.
  'POST /api/quiz/submit': async (req, res, url, s) => {
    if (s.role !== 'student') return send(res, 403, { error: 'Only students take quizzes. This is a preview.' });
    const { attempt_id } = await readJson(req);
    if (!isId(attempt_id)) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    const out = await asUser(s, async q => {
      await q('select private.submit_quiz_attempt($1)', [attempt_id]);
      const [a] = await q('select quiz_id, attempt_number, submitted_at, score, max_score from quiz_attempts where id = $1', [attempt_id]);
      return a;
    });
    return send(res, 200, out);
  },

  // Staff only: every student in the class with their tries and best score, and how many got each question right.
  'GET /api/quiz/class': async (req, res, url, s) => {
    const id = url.searchParams.get('id');
    if (!isId(id)) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [z] = await q('select id, course_id from quizzes where id = $1', [id]);
      if (!z || !(await staffFor(q, s, z.course_id))) return null;
      await q('select private.finish_overdue_quizzes($1)', [z.course_id]);
      const students = await q(`
        select p.id, p.full_name, p.email, p.student_number,
               (select count(*) from quiz_attempts a where a.quiz_id = $1 and a.student_id = p.id and a.submitted_at is not null)::int as tries,
               (select a.started_at from quiz_attempts a where a.quiz_id = $1 and a.student_id = p.id and a.submitted_at is null limit 1) as running_since,
               exists (select 1 from quiz_retakes r where r.quiz_id = $1 and r.student_id = p.id and r.used_at is null) as retake,
               b.score, b.max_score, b.started_at, b.submitted_at
          from enrolments e join profiles p on p.id = e.student_id
          left join lateral (select a.score, a.max_score, a.started_at, a.submitted_at from quiz_attempts a
                              where a.quiz_id = $1 and a.student_id = p.id and a.submitted_at is not null
                              order by a.score * 1.0 / nullif(a.max_score, 0) desc nulls last, a.submitted_at limit 1) b on true
         where e.course_id = $2 order by lower(p.full_name)`, [id, z.course_id]);
      const questions = await q(`
        select qq.id, qq.position, qq.prompt,
               count(x.attempt_id)::int as answered, count(*) filter (where x.is_correct)::int as right
          from quiz_questions qq
          left join quiz_attempt_answers x on x.question_id = qq.id
           and exists (select 1 from quiz_attempts a where a.id = x.attempt_id and a.submitted_at is not null)
         where qq.quiz_id = $1 group by qq.id order by qq.position`, [id]);
      return { students, questions };
    });
    if (!out) return send(res, 404, { error: 'You can only see results for quizzes in courses you teach.' });
    return send(res, 200, out);
  },

  // Staff only: let one student do the quiz again. Their best try still counts.
  'POST /api/quiz/retake': async (req, res, url, s) => {
    const { id, student_id } = await readJson(req);
    if (!isId(id) || !isId(student_id)) return send(res, 404, { error: 'This quiz isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [z] = await q('select id, course_id, closes_at from quizzes where id = $1', [id]);
      if (!z || !(await staffFor(q, s, z.course_id))) return null;
      const [st] = await q(`select (select count(*) from quiz_attempts a where a.quiz_id = $1 and a.student_id = $2 and a.submitted_at is not null)::int as done,
                                   exists (select 1 from quiz_attempts a where a.quiz_id = $1 and a.student_id = $2 and a.submitted_at is null) as running,
                                   exists (select 1 from quiz_retakes r where r.quiz_id = $1 and r.student_id = $2 and r.used_at is null) as waiting`, [id, student_id]);
      if (!st.done) return { error: 'This student hasn’t done the quiz yet, so they can still take it.' };
      if (st.running) return { error: 'This student is doing the quiz right now.' };
      if (st.waiting) return { error: 'This student can already do the quiz again.' };
      await q('insert into quiz_retakes (quiz_id, student_id) values ($1, $2)', [id, student_id]);
      return { ok: true, closed: new Date(z.closes_at) <= Date.now() };
    });
    if (!out) return send(res, 404, { error: 'You can only allow retakes for quizzes in courses you teach.' });
    if (out.error) return send(res, 400, { error: out.error });
    return send(res, 200, out);
  },

  // The gradebook for one course. Staff see every student's assignment marks (released or not) and best quiz
  // scores; students see only their own released marks and quiz scores.
  'GET /api/gradebook': async (req, res, url, s) => {
    const courseId = url.searchParams.get('course_id');
    if (!isId(courseId)) return send(res, 404, { error: 'This course isn’t available to you.' });
    const out = await asUser(s, async q => {
      const [course] = await q('select id, code, name, trimester, is_archived from courses where id = $1', [courseId]);
      if (!course) return null;
      await q('select private.finish_overdue_quizzes($1)', [course.id]);
      const staff = await staffFor(q, s, course.id);
      const items = await q(`
        select * from (
          select 'assignment' as kind, a.id, a.title, a.due_at as at, a.total_points as out_of from assignments a
           where a.course_id = $1 and a.status = 'published'
          union all
          select 'quiz', z.id, z.title, z.closes_at, (select count(*) from quiz_questions qq where qq.quiz_id = z.id)::int from quizzes z
           where z.course_id = $1 and z.status = 'published'
        ) i order by at, title`, [course.id]);
      const students = staff
        ? await q(`select p.id, p.full_name, p.email, p.student_number from enrolments e join profiles p on p.id = e.student_id
                    where e.course_id = $1 order by lower(p.full_name)`, [course.id])
        : [{ id: s.user_id, full_name: s.full_name, student_number: s.student_number }];
      const ids = students.map(x => x.id);
      // The rules only return released marks to students, and only their own.
      const marks = await q(`select k.assignment_id as item, k.student_id, k.mark::float as got, k.released from marks k
                               join assignments a on a.id = k.assignment_id
                              where a.course_id = $1 and a.status = 'published' and k.student_id = any($2::uuid[])`, [course.id, ids]);
      const scores = await q(`select a.quiz_id as item, a.student_id, max(a.score)::float as got, true as released from quiz_attempts a
                                join quizzes z on z.id = a.quiz_id
                               where z.course_id = $1 and z.status = 'published' and a.submitted_at is not null and a.student_id = any($2::uuid[])
                               group by a.quiz_id, a.student_id`, [course.id, ids]);
      return { course, staff, items, students, grades: marks.concat(scores) };
    });
    if (!out) return send(res, 404, { error: 'This course isn’t available to you.' });
    return send(res, 200, out);
  },
};
for (const [k, fn] of Object.entries(quizRoutes)) {
  routes[k] = async (req, res, url) => {
    const s = await personFor(req, res, panelOf(url.searchParams.get('panel')));
    if (!s) return;
    try { return await fn(req, res, url, s); } catch (e) { return dbError(res, e); }
  };
}

// Opens a course file, only for someone allowed to see it (checked by the database's rules).
routes['GET /api/files/open'] = async (req, res, url) => {
  const panel = panelOf(url.searchParams.get('panel'));
  const s = await getSession(req, panel);
  if (!s || nextStep(s, panel) !== 'home') return sendPage(res, 401, 'Please sign in to EduFlex to open this file.');
  const [m] = await asUser(s, q => q('select storage_path from materials where id::text = $1', [text(url.searchParams.get('id'), 40)]));
  if (!m?.storage_path) return sendPage(res, 404, 'This file isn’t available to you.');
  let to;
  try { to = await storage.openUrl(m.storage_path); } catch (e) {
    console.error(e);
    return sendPage(res, 503, 'The file couldn’t be opened just now. Please try again in a moment.');
  }
  res.statusCode = 302;
  res.setHeader('Location', to);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.end();
};

export async function handle(req, res) {
  const url = new URL(req.url, 'http://local');
  const route = routes[`${req.method} ${url.pathname.replace(/\/+$/, '')}`];
  if (!route) return send(res, 404, { error: 'Not found' });
  if (req.method === 'POST') {
    // Only accept form posts from EduFlex's own pages.
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { error: 'Not allowed.' });
  }
  try {
    return await route(req, res, url);
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'Something went wrong on our side. Please try again in a moment.' });
  }
}
