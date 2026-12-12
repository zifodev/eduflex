import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
const dir = '/mnt/project-files/ict301/eduflex-build/app/db/migrations';
const db = new PGlite({ extensions: { pgcrypto } });
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) await db.exec(fs.readFileSync(`${dir}/${f}`, 'utf8'));
let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name); };
const id = async e => (await db.query('select id from profiles where email=$1', [e])).rows[0].id;
const ids = { admin: await id('admin@eduflex.test'), tutor: await id('tutor@eduflex.test'), student: await id('student@eduflex.test') };
async function as(who, aal, fn) {
  await db.exec('begin');
  try {
    await db.query("select set_config('app.user_id',$1,true), set_config('app.aal',$2,true)", [ids[who] ?? '', aal]);
    await db.exec('set local role eduflex_app');
    return await fn();
  } finally { await db.exec('rollback'); }
}
const tryq = async (sql, p=[]) => { try { return { rows: (await db.query(sql, p)).rows }; } catch (e) { return { err: e.message }; } };

// Passwords (made-up test value, only in this local test)
const pw = 'LocalTest' + '12345';
check('short password refused', !!(await tryq("select private.set_password('student@eduflex.test','short1')")).err);
await db.query('select private.set_password($1,$2)', ['student@eduflex.test', pw]);
let r = (await db.query('select * from private.check_password($1,$2,null,null)', ['student@eduflex.test', pw])).rows[0];
check('right password ok', r.result === 'ok' && r.role === 'student');
r = (await db.query('select * from private.check_password($1,$2,null,null)', ['nobody@x.test', pw])).rows[0];
check('unknown email = wrong', r.result === 'wrong');
for (let i = 0; i < 4; i++) { r = (await db.query('select * from private.check_password($1,$2,null,null)', ['student@eduflex.test', 'nope'])).rows[0]; }
check('4 wrong = still wrong', r.result === 'wrong');
r = (await db.query('select * from private.check_password($1,$2,null,null)', ['student@eduflex.test', 'nope'])).rows[0];
check('5th wrong = locked', r.result === 'locked');
r = (await db.query('select * from private.check_password($1,$2,null,null)', ['student@eduflex.test', pw])).rows[0];
check('locked even with right password', r.result === 'locked');
await db.query('select private.set_password($1,$2)', ['student@eduflex.test', pw]);
r = (await db.query('select * from private.check_password($1,$2,null,null)', ['student@eduflex.test', pw])).rows[0];
check('reset unlocks', r.result === 'ok');

// Website role cannot see secrets
check('website role cannot read passwords', !!(await as('admin','aal2', () => tryq('select * from user_credentials'))).err);
check('website role cannot read sessions', !!(await as('admin','aal2', () => tryq('select * from sessions'))).err);
check('website role cannot call set_password', !!(await as('admin','aal2', () => tryq("select private.set_password('student@eduflex.test','Abcdefgh12345')"))).err);

// Profiles
check('signed-out sees no profiles', (await as(null,'aal1', () => tryq('select * from profiles'))).rows?.length === 0);
check('student sees self + tutor', (await as('student','aal1', () => tryq('select * from profiles'))).rows?.length === 2);
check('tutor sees self + student', (await as('tutor','aal1', () => tryq('select * from profiles'))).rows?.length === 2);
check('admin with code sees all 3', (await as('admin','aal2', () => tryq('select * from profiles'))).rows?.length === 3);
check('admin without code sees only self', (await as('admin','aal1', () => tryq('select * from profiles'))).rows?.length === 1);
check('student cannot make self admin', !!(await as('student','aal1', () => tryq("update profiles set role='admin' where id=$1", [ids.student]))).err);
check('student cannot add a course', !!(await as('student','aal1', () => tryq("insert into courses(code,name,trimester) values('X1','X','T1')"))).err);
check('tutor cannot add a course', !!(await as('tutor','aal1', () => tryq("insert into courses(code,name,trimester) values('X1','X','T1')"))).err);
check('admin adds a course', !!(await as('admin','aal2', () => tryq("insert into courses(code,name,trimester) values('X1','X','T1') returning id"))).rows);

// Content: draft vs published
const course = (await db.query("select id from courses where code='EDU101'")).rows[0].id;
await db.query("insert into tutorials(course_id,title,status) values($1,'Draft tut','draft'),($1,'Live tut','published')", [course]);
check('student sees only published tutorial', (await as('student','aal1', () => tryq('select title from tutorials'))).rows?.length === 1);
check('tutor sees both tutorials', (await as('tutor','aal1', () => tryq('select title from tutorials'))).rows?.length === 2);
check('tutor adds tutorial in own course', !!(await as('tutor','aal1', () => tryq("insert into tutorials(course_id,title) values($1,'New') returning created_by", [course]))).rows);
const created = await as('tutor','aal1', async () => (await db.query("insert into tutorials(course_id,title) values($1,'New2') returning created_by", [course])).rows[0].created_by);
check('creator stamped automatically', created === ids.tutor);

// Quiz answer keys hidden from students
const quiz = (await db.query("insert into quizzes(course_id,title,opens_at,closes_at,status) values($1,'Q',now()-interval '1 day',now()+interval '1 day','published') returning id", [course])).rows[0].id;
const q = (await db.query("insert into quiz_questions(quiz_id,position,prompt) values($1,1,'2+2?') returning id", [quiz])).rows[0].id;
const o = (await db.query("insert into quiz_options(question_id,position,option_text) values($1,1,'4') returning id", [q])).rows[0].id;
await db.query('insert into quiz_answer_keys values($1,$2)', [q, o]);
check('student sees question', (await as('student','aal1', () => tryq('select * from quiz_questions'))).rows?.length === 1);
check('student cannot see answer key', (await as('student','aal1', () => tryq('select * from quiz_answer_keys'))).rows?.length === 0);
check('tutor sees answer key', (await as('tutor','aal1', () => tryq('select * from quiz_answer_keys'))).rows?.length === 1);

// Submissions + marks
const asg = (await db.query("insert into assignments(course_id,title,total_points,due_at,status) values($1,'A1',100,now()+interval '7 days','published') returning id", [course])).rows[0].id;
check('student submits link', !!(await as('student','aal1', () => tryq("insert into submissions(assignment_id,url) values($1,'https://example.com/work') returning id", [asg]))).rows);
check('student cannot submit as someone else', (await as('student','aal1', async () => (await db.query("insert into submissions(assignment_id,student_id,url) values($1,$2,'https://example.com/w') returning student_id", [asg, ids.tutor])).rows[0].student_id)) === ids.student);
check('student cannot give self a mark', !!(await as('student','aal1', () => tryq('insert into marks(assignment_id,student_id,mark) values($1,$2,100)', [asg, ids.student]))).err);
check('tutor marks', !!(await as('tutor','aal1', () => tryq('insert into marks(assignment_id,student_id,mark) values($1,$2,80) returning marked_by', [asg, ids.student]))).rows);

// Audit trail
await as('admin','aal2', () => db.query("update courses set name='Getting Started with EduFlex (updated)' where id=$1", [course]));
// (rolled back with the test transaction; check audit writes inside one)
const audited = await as('admin','aal2', async () => { await db.query("update courses set name='Renamed' where id=$1", [course]); await db.exec('reset role'); return (await db.query("select actor_id, details from audit_log where target_table='courses' order by id desc limit 1")).rows[0]; });
check('audit records who changed what', audited?.actor_id === ids.admin && audited.details.name?.to === 'Renamed');

// Step 4: enrolment and course files rules
{
  const c2 = (await db.query("insert into courses(code,name,trimester) values('RUL401','Rules','T1 2027') returning id")).rows[0].id;
  check('tutor cannot enrol students', !!(await as('tutor','aal1', () => tryq('insert into enrolments(course_id,student_id) values($1,$2)', [c2, ids.student]))).err);
  check('admin without code cannot enrol', !!(await as('admin','aal1', () => tryq('insert into enrolments(course_id,student_id) values($1,$2)', [c2, ids.student]))).err);
  check('admin enrols a student', !!(await as('admin','aal2', () => tryq('insert into enrolments(course_id,student_id) values($1,$2) returning 1', [c2, ids.student]))).rows);
  const t = await as('admin','aal2', () => tryq('insert into enrolments(course_id,student_id) values($1,$2)', [c2, ids.tutor]));
  check('a tutor cannot be enrolled', /Only students/.test(t.err || ''));
  check('student cannot read import history', ((await as('student','aal1', () => tryq('select * from enrolment_imports'))).rows || []).length === 0);
  const m = (await db.query("insert into materials(course_id,title,link_url,is_published) values($1,'Hidden','https://example.com',false) returning id", [c2])).rows[0].id;
  await db.query('insert into enrolments(course_id,student_id) values($1,$2)', [c2, ids.student]);
  check('student cannot see a hidden file', (await as('student','aal1', () => db.query('select id from materials where id=$1', [m]))).rows.length === 0);
  await db.query('update materials set is_published = true where id=$1', [m]);
  check('enrolled student sees a published file', (await as('student','aal1', () => db.query('select id from materials where id=$1', [m]))).rows.length === 1);
  check('student cannot add files', !!(await as('student','aal1', () => tryq("insert into materials(course_id,title,link_url) values($1,'x','https://e.com')", [c2]))).err);
  check('student cannot change files', (await as('student','aal1', () => db.query("update materials set title='hacked' where id=$1 returning id", [m]))).rows.length === 0);
  check('tutor not teaching the course cannot see its files', (await as('tutor','aal1', () => db.query('select id from materials where id=$1', [m]))).rows.length === 0);
}

// Step 8: quiz functions and rules
{
  await db.query("update quizzes set time_limit_minutes = 10 where id=$1", [quiz]);
  check('student cannot insert a quiz try directly', !!(await as('student','aal1', () => tryq('insert into quiz_attempts(quiz_id,student_id) values($1,$2)', [quiz, ids.student]))).err);
  check('student cannot change a score', (await as('student','aal1', async () => { await db.query('select private.start_quiz_attempt($1)', [quiz]); return db.query('update quiz_attempts set score = 99 returning id'); })).rows.length === 0);
  check('tutor cannot start a quiz try', /students/i.test((await as('tutor','aal1', () => tryq('select private.start_quiz_attempt($1)', [quiz]))).err || ''));
  const att = await as('student','aal1', async () => {
    const a = (await db.query('select private.start_quiz_attempt($1) as a', [quiz])).rows[0].a;
    await db.query('select private.save_quiz_answer($1,$2,$3)', [a, q, o]);
    await db.query('select private.submit_quiz_attempt($1)', [a]);
    const row = (await db.query('select score, max_score from quiz_attempts where id=$1', [a])).rows[0];
    const rev = await tryq('select * from private.quiz_review($1)', [a]);
    return { row, rev };
  });
  check('student function marks the try', att.row.score === 1 && att.row.max_score === 1);
  check('no review for a student before the quiz closes', !!att.rev.err || att.rev.rows.length === 0);
  check('student still cannot read answer keys', (await as('student','aal1', () => tryq('select * from quiz_answer_keys'))).rows?.length === 0);
  const c3 = (await db.query("insert into courses(code,name,trimester) values('QZ301','Other','T1 2027') returning id")).rows[0].id;
  const z3 = (await db.query("insert into quizzes(course_id,title,opens_at,closes_at,status) values($1,'Other',now()-interval '1 day',now()+interval '1 day','published') returning id", [c3])).rows[0].id;
  await db.query("insert into quiz_questions(quiz_id,position,prompt) values($1,1,'x')", [z3]);
  check('student cannot start a quiz in a course they are not in', !!(await as('student','aal1', () => tryq('select private.start_quiz_attempt($1)', [z3]))).err);
  check('student cannot finish overdue tries in another course', (await as('student','aal1', () => tryq('select private.finish_overdue_quizzes($1) as n', [c3]))).rows?.[0]?.n === 0);
  check('student cannot allow own retake', !!(await as('student','aal1', () => tryq('insert into quiz_retakes(quiz_id,student_id) values($1,$2)', [quiz, ids.student]))).err);
  check('marking function is not callable by the website', !!(await as('student','aal1', () => tryq("select private.mark_quiz_attempt('00000000-0000-0000-0000-000000000000')"))).err);
}

console.log(`\n${pass} passed, ${fail} failed`);
