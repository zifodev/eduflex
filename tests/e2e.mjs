import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

const db = await PGlite.create({ extensions: { pgcrypto } });
const sock = new PGLiteSocketServer({ db, port: 55432, host: '127.0.0.1' });
await sock.start();
process.env.DATABASE_URL = 'postgres://postgres@127.0.0.1:55432/postgres';
process.env.APP_SECRET = crypto.randomBytes(32).toString('hex');
process.env.COOKIE_SECURE = 'false';
const fsm = await import('node:fs');
await db.exec('create schema if not exists private; create table if not exists private.schema_migrations (name text primary key)');
for (const f of fsm.readdirSync('./app/db/migrations').sort()) { await db.exec(fsm.readFileSync('./app/db/migrations/' + f, 'utf8')); console.log('applied', f); }
const { setPool } = await import('./app/lib/db.js');
const pg = (await import('pg')).default;
setPool(new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 }));
const fakeFiles = new Map();
const { setStorage } = await import('./app/lib/storage.js');
setStorage({
  ready: () => true,
  async handleUpload(body, req, allow) {
    if (body?.type !== 'blob.generate-presigned-url') throw new Error('Not allowed');
    await allow(body.payload.pathname, body.payload.clientPayload);
    return { type: body.type, presignedUrlPayload: { fake: true } };
  },
  info: async p => fakeFiles.get(p) || null,
  openUrl: async p => 'https://files.example/' + p,
  remove: async p => { fakeFiles.delete(p); },
});
const { server } = await import('./app/server.js');
await new Promise(r => server.listen(3999, r));
const base = 'http://127.0.0.1:3999';
let pass = 0, fail = 0; const check = (n, c) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n); };
const jars = {};
async function call(jar, method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie: jars[jar] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() || [];
  for (const c of sc) { const [kv] = c.split(';'); const [k, v] = kv.split('='); const m = Object.fromEntries((jars[jar] || '').split('; ').filter(Boolean).map(x => x.split('='))); if (v) m[k] = v; else delete m[k]; jars[jar] = Object.entries(m).map(([a, b]) => `${a}=${b}`).join('; '); }
  return { status: r.status, data: await r.json().catch(() => null) };
}

async function asStudentCannotInsert() {
  const sid = (await q("select id from profiles where role = 'student' limit 1")).rows[0].id;
  try {
    await db.transaction(async tx => {
      await tx.query("select set_config('app.user_id', $1, true), set_config('app.aal', 'aal1', true)", [sid]);
      await tx.query('set local role eduflex_app');
      await tx.query("insert into announcements (title, body) values ('x', 'y')");
      throw new Error('inserted');
    });
  } catch (e) { return e.message !== 'inserted'; }
  return false;
}
const q = (s, p) => db.query(s, p);
// The user would do this in the Neon SQL editor with their own passwords; here made-up local values.
const pw = { admin: 'LocalAdmin' + '0001', tutor: 'LocalTutor' + '0002', student: 'LocalStud' + '00003' };
for (const k of Object.keys(pw)) await q('select private.set_password($1,$2)', [`${k}@eduflex.test`, pw[k]]);

let r = await call('s', 'POST', '/api/auth/sign-in', { email: 'student@eduflex.test', password: pw.student, panel: 'site' });
check('student signs in', r.status === 200 && r.data.next === 'home');
r = await call('s', 'GET', '/api/auth/me?panel=site');
check('student sees EDU101', r.data.courses?.length === 1 && r.data.courses[0].code === 'EDU101' && r.data.courses[0].tutors === 'Daniel Reyes');
r = await call('s', 'GET', '/api/auth/me?panel=admin');
check('student has no admin session', r.status === 401);
r = await call('x', 'POST', '/api/auth/sign-in', { email: 'student@eduflex.test', password: pw.student, panel: 'admin' });
check('student refused on admin panel', r.status === 403);
r = await call('t', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: pw.tutor, panel: 'site' });
r = await call('t', 'GET', '/api/auth/me?panel=site');
check('tutor sees class size', r.data.courses?.[0].class_size === 1);
r = await call('y', 'POST', '/api/auth/sign-in', { email: 'admin@eduflex.test', password: pw.admin, panel: 'site' });
check('admin sent to admin panel', r.status === 403 && r.data.go === '/admin/');

// Admin: password, then authenticator setup
r = await call('a', 'POST', '/api/auth/sign-in', { email: 'admin@eduflex.test', password: pw.admin, panel: 'admin' });
check('admin first step asks for code setup', r.data.next === 'set-up-code');
r = await call('a', 'GET', '/api/auth/me?panel=admin');
check('admin data hidden before code', r.data.next === 'set-up-code' && !r.data.counts);
r = await call('a', 'POST', '/api/auth/code-setup', {});
check('QR code made', r.data.qr?.startsWith('<svg') && r.data.key);
const { totpAt, decrypt } = await import('./app/lib/security.js');
const secret = r.data.key.replace(/\s/g, '');
r = await call('a', 'POST', '/api/auth/code-verify', { code: '000000' === totpAt(secret, Math.floor(Date.now() / 30000)) ? '111111' : '000000' });
check('wrong code refused', r.status === 401);
r = await call('a', 'POST', '/api/auth/code-verify', { code: totpAt(secret, Math.floor(Date.now() / 30000)) });
check('right code accepted', r.status === 200);
r = await call('a', 'GET', '/api/auth/me?panel=admin');
check('admin sees counts after code', r.data.counts?.people === 3 && r.data.me.verified_with_code);
const stored = (await q('select totp_secret_enc from user_credentials c join profiles p on p.id=c.user_id where p.email=$1', ['admin@eduflex.test'])).rows[0].totp_secret_enc;
check('secret stored encrypted', !stored.includes(secret) && decrypt(stored) === secret);
r = await call('b', 'POST', '/api/auth/sign-in', { email: 'admin@eduflex.test', password: pw.admin, panel: 'admin' });
check('next sign-in asks for code', r.data.next === 'enter-code');
r = await call('b', 'POST', '/api/auth/code-verify', { code: totpAt(secret, Math.floor(Date.now() / 30000)) });
check('same code cannot be reused', r.status === 401);

// Change password
await q("update profiles set must_change_password = true where email='student@eduflex.test'");
r = await call('s2', 'POST', '/api/auth/sign-in', { email: 'student@eduflex.test', password: pw.student, panel: 'site' });
check('must-change sends to change page', r.data.next === 'change-password');
r = await call('s2', 'POST', '/api/auth/change-password', { panel: 'site', current: pw.student, next: 'short1' });
check('weak new password refused', r.status === 400);
r = await call('s2', 'POST', '/api/auth/change-password', { panel: 'site', current: pw.student, next: 'NewLocalStud123' });
check('password changed', r.status === 200 && r.data.next === 'home');
r = await call('s', 'GET', '/api/auth/me?panel=site');
check('other devices signed out', r.status === 401);

// Lockout, idle timeout, sign out
for (let i = 0; i < 4; i++) await call('z', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: 'wrong', panel: 'site' });
r = await call('z', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: 'wrong', panel: 'site' });
check('locked after 5 wrong', r.status === 423);
await q("update sessions set last_active_at = now() - interval '16 minutes' where user_id = (select id from profiles where email='tutor@eduflex.test')");
r = await call('t', 'GET', '/api/auth/me?panel=site');
check('idle 15 min signs out', r.status === 401);
r = await call('s2', 'POST', '/api/auth/sign-out', { panel: 'site' });
r = await call('s2', 'GET', '/api/auth/me?panel=site');
check('sign out works', r.status === 401);
r = await fetch(base + '/api/auth/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
check('other websites cannot post', r.status === 403);
// ===== Step 3: admin panel people and courses =====
const code = () => totpAt(secret, Math.floor(Date.now() / 30000));
// Fresh verified admin session (the earlier one was used up). Wait for a new 30-second code window.
await new Promise(res => setTimeout(res, (30 - (Math.floor(Date.now() / 1000) % 30)) * 1000 + 200));
r = await call('A', 'POST', '/api/auth/sign-in', { email: 'admin@eduflex.test', password: pw.admin, panel: 'admin' });
r = await call('A', 'GET', '/api/admin/people');
check('people list needs the 6-digit code first', r.status === 403);
r = await call('A', 'POST', '/api/auth/code-verify', { code: code() });
check('admin verified again', r.status === 200);
r = await call('A', 'GET', '/api/admin/people');
check('admin lists people', r.status === 200 && r.data.total === 3 && r.data.people.some(p => p.is_me));
r = await call('s', 'GET', '/api/admin/people');
check('non-admin cannot list people', r.status === 401);
r = await call('t3', 'POST', '/api/auth/sign-in', { email: 'student@eduflex.test', password: 'NewLocalStud123', panel: 'site' });
r = await call('t3', 'POST', '/api/admin/people', { full_name: 'X', email: 'x@y.com', role: 'student', password: 'Abcdefgh12345' });
check('student cannot add people', r.status === 401);

r = await call('A', 'POST', '/api/admin/people', { full_name: 'Mia Chen', email: 'Mia.Chen@Example.com', role: 'student', student_number: '20031111', password: 'FirstPass1234' });
check('admin adds one student', r.status === 200 && r.data.id);
const miaId = r.data.id;
const mia = (await q("select p.*, c.password_hash from profiles p join user_credentials c on c.user_id=p.id where p.email='mia.chen@example.com'")).rows[0];
check('new account stored with hashed password, no forced change', mia && mia.password_hash.startsWith('$2') && !mia.password_hash.includes('FirstPass') && mia.must_change_password === false && mia.created_by);
r = await call('m', 'POST', '/api/auth/sign-in', { email: 'mia.chen@example.com', password: 'FirstPass1234', panel: 'site' });
check('new student signs in straight to home', r.status === 200 && r.data.next === 'home');
r = await call('A', 'POST', '/api/admin/people', { full_name: 'Mia Two', email: 'mia.chen@example.com', role: 'student', password: 'FirstPass1234' });
check('duplicate email refused with reason', r.status === 400 && /already uses this email/.test(r.data.error));
r = await call('A', 'POST', '/api/admin/people', { full_name: 'Weak', email: 'weak@example.com', role: 'tutor', password: 'short1' });
check('weak first password refused', r.status === 400);
r = await call('A', 'POST', '/api/admin/people', { full_name: 'Boss', email: 'boss@example.com', role: 'admin', password: 'FirstPass1234' });
check('cannot make admin accounts here', r.status === 400);

const bulk = [];
for (let i = 0; i < 25; i++) bulk.push({ full_name: `Student ${i}`, email: `s${i}@example.com`, role: i < 2 ? 'tutor' : 'student', student_number: `2004${String(i).padStart(4, '0')}`, password: `Bulkpass${i}xyz9` });
bulk[24].email = 'mia.chen@example.com';
r = await call('A', 'POST', '/api/admin/people/bulk', { rows: bulk });
check('bulk adds 24, skips 1 with reason', r.status === 200 && r.data.results.filter(x => x.status === 'added').length === 24 && r.data.results[24].status === 'skipped');
const t0 = (await q("select role, student_number from profiles where email='s0@example.com'")).rows[0];
check('tutor rows get no student number', t0.role === 'instructor' && t0.student_number === null);
r = await call('A', 'POST', '/api/admin/people/bulk', { rows: Array(26).fill(bulk[0]) });
check('more than 25 rows per request refused', r.status === 400);
r = await call('A', 'GET', '/api/admin/people?q=student%201&role=student');
check('search works', r.status === 200 && r.data.people.every(p => p.role === 'student' && /student 1/i.test(p.full_name)) && r.data.total === 10);
r = await call('A', 'GET', '/api/admin/people?page=0');
check('paging: 50 per page, total counted', r.data.people.length === 28 && r.data.total === 28);

r = await call('A', 'POST', '/api/admin/people/update', { id: miaId, full_name: 'Mia Chen-Li', email: 'mia.chen@example.com', role: 'student', student_number: '20031111', is_active: false });
check('admin switches an account off', r.status === 200);
r = await call('m', 'GET', '/api/auth/me?panel=site');
check('switched-off student signed out at once', r.status === 401);
r = await call('m', 'POST', '/api/auth/sign-in', { email: 'mia.chen@example.com', password: 'FirstPass1234', panel: 'site' });
check('switched-off student cannot sign in', r.status === 403);
r = await call('A', 'POST', '/api/admin/people/update', { id: miaId, full_name: 'Mia Chen-Li', email: 'mia.chen@example.com', role: 'student', student_number: '20031111', is_active: true });
r = await call('A', 'POST', '/api/admin/people/password', { id: miaId, password: 'ResetPass5678' });
check('admin gives a new password', r.status === 200);
r = await call('m', 'POST', '/api/auth/sign-in', { email: 'mia.chen@example.com', password: 'ResetPass5678', panel: 'site' });
check('student signs in with the new password', r.status === 200 && r.data.next === 'home');
const adminId = (await q("select id from profiles where email='admin@eduflex.test'")).rows[0].id;
r = await call('A', 'POST', '/api/admin/people/update', { id: adminId, full_name: 'EduFlex Admin', email: 'admin@eduflex.test', role: 'student', is_active: false });
check('admin cannot switch off own account', r.status === 400);
r = await call('A', 'POST', '/api/admin/people/password', { id: adminId, password: 'ResetPass5678' });
check('admin cannot reset own password here', r.status === 403);
const tutorId = (await q("select id from profiles where email='tutor@eduflex.test'")).rows[0].id;
r = await call('A', 'POST', '/api/admin/people/update', { id: tutorId, full_name: 'Daniel Reyes', email: 'tutor@eduflex.test', role: 'student', is_active: true });
check('role change blocked while tutor teaches a course', r.status === 400 && /teaches 1/.test(r.data.error));

// Lock and unlock (the tutor was locked earlier in this test)
r = await call('A', 'GET', '/api/admin/people?status=locked');
check('locked filter finds the tutor', r.data.people.length === 1 && r.data.people[0].email === 'tutor@eduflex.test');
r = await call('A', 'POST', '/api/admin/people/unlock', { id: tutorId });
check('admin unlocks', r.status === 200);
r = await call('t4', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: 'wrong-once', panel: 'site' });
check('one wrong password after unlock does not re-lock', r.status === 401);
r = await call('t4', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: pw.tutor, panel: 'site' });
check('unlocked tutor signs in', r.status === 200);

// Courses
r = await call('A', 'POST', '/api/admin/courses', { code: 'ict301', name: 'IT Project 1', trimester: 'T1 2027', description: 'Group project' });
check('admin adds a course', r.status === 200);
const ictId = r.data.id;
r = await call('A', 'POST', '/api/admin/courses', { code: 'ICT301', name: 'Copy', trimester: 'T1 2027' });
check('duplicate course refused', r.status === 400 && /already a ICT301/.test(r.data.error));
const s0Id = (await q("select id from profiles where email='s0@example.com'")).rows[0].id;
r = await call('A', 'POST', '/api/admin/courses/tutors', { course_id: ictId, tutor_id: s0Id, action: 'add' });
check('admin assigns a tutor', r.status === 200);
r = await call('A', 'POST', '/api/admin/courses/tutors', { course_id: ictId, tutor_id: miaId, action: 'add' });
check('a student cannot be made a tutor of a course', r.status === 400);
r = await call('A', 'GET', '/api/admin/courses');
check('courses list with tutors', r.status === 200 && r.data.courses.find(c => c.code === 'ICT301').tutors[0].name === 'Student 0' && r.data.tutors.length === 3);
await call('n0', 'POST', '/api/auth/sign-in', { email: 's0@example.com', password: 'Bulkpass0xyz9', panel: 'site' });
r = await call('n0', 'GET', '/api/auth/me?panel=site');
check('new tutor sees the course at once', r.data.courses?.some(c => c.code === 'ICT301'));
r = await call('A', 'POST', '/api/admin/courses', { id: ictId, code: 'ICT301', name: 'IT Project 1 (renamed)', trimester: 'T1 2027' });
check('admin edits a course', r.status === 200);
r = await call('A', 'POST', '/api/admin/courses/archive', { id: ictId, archived: true });
r = await call('n0', 'GET', '/api/auth/me?panel=site');
check('archived course hidden from tutor', r.data.courses?.length === 0);
r = await call('A', 'POST', '/api/admin/courses/archive', { id: ictId, archived: false });
r = await call('A', 'POST', '/api/admin/courses/tutors', { course_id: ictId, tutor_id: s0Id, action: 'remove' });
r = await call('n0', 'GET', '/api/auth/me?panel=site');
check('removed tutor no longer sees it', r.data.courses?.length === 0);
const audit = (await q("select count(*)::int n from audit_log where actor_id = $1", [adminId])).rows[0].n;
check('admin changes recorded in the audit trail', audit >= 30);
r = await call('A', 'POST', '/api/admin/people', { full_name: 'X', email: 'x2@example.com', role: 'student', password: 'Abcdefgh12345' });
const forged = await fetch(base + '/api/admin/people', { method: 'POST', headers: { 'Content-Type': 'application/json', origin: 'https://evil.example', cookie: jars.A }, body: '{}' });
check('other websites cannot use the admin session', forged.status === 403);

// ===== Step 4: class lists and course files =====
const sid = async e => (await q('select id from profiles where email=$1', [e])).rows[0].id;
r = await call('A', 'GET', `/api/admin/enrolments?course_id=${ictId}`);
check('class list starts empty', r.status === 200 && r.data.students.length === 0 && r.data.course.code === 'ICT301');
r = await call('A', 'GET', `/api/admin/enrolments/find?course_id=${ictId}&q=Student%201`);
check('find shows students only, not tutors', r.status === 200 && r.data.students.length > 0 && r.data.students.every(s => s.email !== 's1@example.com'));
const s10 = await sid('s10@example.com');
r = await call('A', 'POST', '/api/admin/enrolments', { course_id: ictId, student_id: s10 });
check('admin enrols one student', r.status === 200);
r = await call('A', 'POST', '/api/admin/enrolments', { course_id: ictId, student_id: s10 });
check('enrolling twice is refused', r.status === 400 && /already/.test(r.data.error));
r = await call('A', 'POST', '/api/admin/enrolments', { course_id: ictId, student_id: s0Id });
check('a tutor cannot be enrolled as a student', r.status === 400 && /Only students/.test(r.data.error));
r = await call('A', 'POST', '/api/admin/enrolments', { course_id: '00000000-0000-0000-0000-000000000000', student_id: s10 });
check('enrolling in a missing course is refused', r.status === 404);
await q("update profiles set is_active = false where email = 's11@example.com'");
r = await call('A', 'POST', '/api/admin/enrolments', { course_id: ictId, student_id: await sid('s11@example.com') });
check('switched-off student cannot be enrolled', r.status === 400 && /switched off/.test(r.data.error));
r = await call('A', 'GET', `/api/admin/enrolments/find?course_id=${ictId}&q=s1`);
check('find hides students already in the class', !r.data.students.some(s => s.email === 's10@example.com'));

await call('st10', 'POST', '/api/auth/sign-in', { email: 's10@example.com', password: 'Bulkpass10xyz9', panel: 'site' });
r = await call('st10', 'GET', '/api/auth/me?panel=site');
check('enrolled student sees the course at once', r.data.courses?.some(c => c.code === 'ICT301'));
r = await call('st10', 'GET', `/api/course?id=${ictId}`);
check('student opens the course page, no class list', r.status === 200 && r.data.course.code === 'ICT301' && r.data.students === null);
await call('st12', 'POST', '/api/auth/sign-in', { email: 's12@example.com', password: 'Bulkpass12xyz9', panel: 'site' });
r = await call('st12', 'GET', `/api/course?id=${ictId}`);
check('student not in the class cannot open it', r.status === 404);
r = await call('st10', 'GET', '/api/admin/enrolments?course_id=' + ictId);
check('student cannot use the admin class list', r.status === 401);

const csv = [
  { email: 's12@example.com' }, { student_number: '20040013' }, { email: 's10@example.com' }, { email: 'nobody@example.com' },
  { email: 's0@example.com' }, { email: 's12@example.com' }, { email: 's14@example.com', student_number: '20040015' },
  { email: '', student_number: '' }, { email: 'S16@Example.com' }, { email: 's11@example.com' },
];
const before = (await q('select count(*)::int n from enrolments where course_id=$1', [ictId])).rows[0].n;
r = await call('A', 'POST', '/api/admin/enrolments/import', { course_id: ictId, file_name: 'ict301.csv', rows: csv, save: false });
const st = n => r.data.results.find(x => x.n === n);
check('CSV check: 3 to add, 1 already, 6 skipped', r.status === 200 && r.data.summary.add === 3 && r.data.summary.already === 1 && r.data.summary.skip === 6);
check('CSV check gives reasons', /No account/.test(st(4).message) && /not a student/.test(st(5).message) && /earlier/.test(st(6).message)
  && /different people/.test(st(7).message) && /No email/.test(st(8).message) && /switched off/.test(st(10).message) && st(2).status === 'add');
check('CSV check changes nothing', (await q('select count(*)::int n from enrolments where course_id=$1', [ictId])).rows[0].n === before);
r = await call('A', 'POST', '/api/admin/enrolments/import', { course_id: ictId, file_name: 'ict301.csv', rows: csv, save: true });
check('CSV adds 3 students', r.status === 200 && r.data.saved && r.data.summary.add === 3);
const imp = (await q('select * from enrolment_imports where course_id=$1', [ictId])).rows;
check('CSV import is recorded with problems', imp.length === 1 && imp[0].rows_added === 3 && imp[0].rows_total === 10 && imp[0].error_report.length === 6);
r = await call('A', 'POST', '/api/admin/enrolments/import', { course_id: ictId, rows: Array(2001).fill({ email: 'a@b.co' }) });
check('more than 2,000 rows refused', r.status === 400);
r = await call('A', 'GET', `/api/admin/enrolments?course_id=${ictId}`);
check('class list shows 4 and the import', r.data.students.length === 4 && r.data.imports.length === 1 && r.data.students[0].enrolled_by);
r = await call('A', 'POST', '/api/admin/enrolments/remove', { course_id: ictId, student_ids: [await sid('s12@example.com'), await sid('s13@example.com')] });
check('admin removes 2 students', r.status === 200 && r.data.removed === 2);
r = await call('st12', 'GET', `/api/course?id=${ictId}`);
check('removed student loses the course at once', r.status === 404);
r = await call('A', 'POST', '/api/admin/courses/tutors', { course_id: ictId, tutor_id: s0Id, action: 'add' });
r = await call('n0', 'GET', `/api/course?id=${ictId}`);
check('tutor sees the class list', r.status === 200 && r.data.teaches && r.data.students.length === 2);

// Files and links (the file store is a stand-in here)
r = await call('A', 'GET', `/api/admin/materials?course_id=${ictId}`);
check('files list starts empty', r.status === 200 && r.data.materials.length === 0 && r.data.storage_ready && r.data.types['application/pdf']);
const goodPath = `courses/${ictId}/${crypto.randomUUID()}/Week-1-slides.pdf`;
const permit = (pathname, cid = ictId) => ({ type: 'blob.generate-presigned-url', payload: { pathname, clientPayload: JSON.stringify({ course_id: cid }), multipart: false } });
r = await call('A', 'POST', '/api/admin/materials/upload', permit(goodPath));
check('admin gets an upload permit', r.status === 200 && r.data.presignedUrlPayload);
r = await call('A', 'POST', '/api/admin/materials/upload', permit(`courses/${ictId}/x/../../other.pdf`));
check('odd file paths refused', r.status === 400);
r = await call('A', 'POST', '/api/admin/materials/upload', permit(goodPath, '00000000-0000-0000-0000-000000000000'));
check('permit for a missing course refused', r.status === 400);
r = await call('A', 'POST', '/api/admin/materials/upload', { type: 'blob.upload-completed', payload: {} });
check('only permit requests accepted', r.status === 400);
r = await call('n0', 'POST', '/api/admin/materials/upload', permit(goodPath));
check('tutor cannot get an admin upload permit', r.status === 401);
r = await call('A', 'POST', '/api/admin/materials', { course_id: ictId, title: 'Week 1 slides', pathname: goodPath, file_name: 'Week 1 slides.pdf' });
check('file not uploaded yet is refused', r.status === 400 && /didn’t finish/.test(r.data.error));
fakeFiles.set(goodPath, { size: 123456, contentType: 'application/pdf', url: 'https://store.example/' + goodPath });
r = await call('A', 'POST', '/api/admin/materials', { course_id: ictId, title: 'Week 1 slides', description: 'Intro', pathname: goodPath, file_name: 'Week 1 slides.pdf' });
check('admin adds a file', r.status === 200);
const fileId = r.data.id;
const badPath = `courses/${ictId}/${crypto.randomUUID()}/page.html`;
fakeFiles.set(badPath, { size: 10, contentType: 'text/html', url: 'x' });
r = await call('A', 'POST', '/api/admin/materials', { course_id: ictId, title: 'Bad', pathname: badPath });
check('disallowed file type refused and deleted', r.status === 400 && !fakeFiles.has(badPath));
r = await call('A', 'POST', '/api/admin/materials', { course_id: ictId, title: 'Video', link_url: 'javascript:alert(1)' });
check('unsafe link refused', r.status === 400);
r = await call('A', 'POST', '/api/admin/materials', { course_id: ictId, title: 'Video', link_url: 'https://www.youtube.com/watch?v=abc', is_published: false });
check('admin adds a hidden link', r.status === 200);
r = await call('st10', 'GET', `/api/course?id=${ictId}`);
check('student sees the file but not the hidden link', r.data.materials.length === 1 && r.data.materials[0].title === 'Week 1 slides');
r = await call('n0', 'GET', `/api/course?id=${ictId}`);
check('tutor sees both', r.data.materials.length === 2);
const open = (jar, id, panel = 'site') => fetch(`${base}/api/files/open?panel=${panel}&id=${id}`, { redirect: 'manual', headers: { cookie: jars[jar] || '' } });
let o = await open('st10', fileId);
check('enrolled student opens the file (short-lived link)', o.status === 302 && o.headers.get('location') === 'https://files.example/' + goodPath);
o = await open('st12', fileId);
check('student not in the class cannot open it', o.status === 404);
o = await open('nobody', fileId);
check('signed-out person cannot open it', o.status === 401);
o = await open('A', fileId, 'admin');
check('admin opens the file', o.status === 302);
r = await call('A', 'POST', '/api/admin/materials/update', { id: fileId, title: 'Week 1 slides', is_published: false });
r = await call('st10', 'GET', `/api/course?id=${ictId}`);
o = await open('st10', fileId);
check('hidden file disappears for students', r.data.materials.length === 0 && o.status === 404);
r = await call('A', 'POST', '/api/admin/materials/remove', { id: fileId });
check('admin removes the file and it is deleted from storage', r.status === 200 && !fakeFiles.has(goodPath));
r = await call('A', 'GET', `/api/admin/materials?course_id=${ictId}`);
check('files list shows the remaining link', r.data.materials.length === 1 && r.data.materials[0].link_url);

r = await call('A', 'POST', '/api/admin/courses/archive', { id: ictId, archived: true });
r = await call('A', 'POST', '/api/admin/enrolments/import', { course_id: ictId, rows: [{ email: 's15@example.com' }], save: true });
check('no enrolling into an archived course', r.status === 400 && /archived/.test(r.data.error));
r = await call('A', 'POST', '/api/admin/enrolments', { course_id: ictId, student_id: await sid('s15@example.com') });
check('no single enrolling into an archived course', r.status === 400 && /archived/.test(r.data.error));
await call('A', 'POST', '/api/admin/courses/archive', { id: ictId, archived: false });
const enrAudit = (await q("select count(*)::int n from audit_log where target_table = 'enrolments'")).rows[0].n;
check('enrolment changes recorded in the audit trail', enrAudit >= 6);
for (const p of ['/admin/course.html', '/course.html', '/assets/admin-course.js', '/assets/blob-upload.js']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

for (const p of ['/admin/people.html', '/admin/courses.html', '/assets/admin.js', '/admin/change-password.html']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }
for (const p of ['/', '/home.html', '/admin/', '/admin/code.html', '/admin/home.html', '/change-password.html', '/assets/app.js']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

// ===== Step 5: student and tutor dashboards =====
await q("update profiles set locked_until = null where email = 'tutor@eduflex.test'");
await q("delete from login_attempts where email = 'tutor@eduflex.test'");
await call('T5', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: pw.tutor, panel: 'site' });
await call('S5', 'POST', '/api/auth/sign-in', { email: 'student@eduflex.test', password: 'NewLocalStud123', panel: 'site' });
const eduId = (await q("select id from courses where code = 'EDU101'")).rows[0].id;
const stuId = await sid('student@eduflex.test');
const ins = async (sql, p) => (await q(sql + ' returning id', p)).rows[0].id;
const asg = (c, t, days, st = 'published') => ins(`insert into assignments (course_id, title, total_points, due_at, status) values ($1, $2, 100, now() + ($3 || ' days')::interval, $4)`, [c, t, String(days), st]);
const quiz = (c, t, o, cl, st = 'published') => ins(`insert into quizzes (course_id, title, opens_at, closes_at, status) values ($1, $2, now() + ($3 || ' hours')::interval, now() + ($4 || ' hours')::interval, $5)`, [c, t, String(o), String(cl), st]);
const essay = await asg(eduId, 'Essay 1', 2);
await asg(eduId, 'Secret draft', 3, 'draft');
await asg(eduId, 'Far away', 30);
await asg(eduId, 'Late one', -2);
const handed = await asg(eduId, 'Handed in', -1);
const hidden = await asg(eduId, 'Marked but held back', -1);
await asg(ictId, 'ICT only', 1);
await quiz(eduId, 'Quiz open', -1, 120);
await quiz(eduId, 'Quiz later', 72, 240);
await quiz(eduId, 'Draft quiz', -1, 48, 'draft');
const t1 = await ins(`insert into tutorials (course_id, title, status) values ($1, 'Tutorial A', 'published')`, [eduId]);
await ins(`insert into tutorials (course_id, title, status) values ($1, 'Tutorial B', 'published')`, [eduId]);
await ins(`insert into tutorials (course_id, title, status) values ($1, 'Tutorial draft', 'draft')`, [eduId]);
await q(`insert into tutorial_progress (tutorial_id, student_id, status) values ($1, $2, 'complete')`, [t1, stuId]);
await q(`insert into materials (course_id, title, link_url, is_published) values ($1, 'Reading list', 'https://example.com/reading', true)`, [eduId]);
await q(`insert into materials (course_id, title, link_url, is_published) values ($1, 'Hidden notes', 'https://example.com/hidden', false)`, [eduId]);
for (const a of [handed, hidden]) await q(`insert into submissions (assignment_id, student_id, url) values ($1, $2, 'https://example.com/work')`, [a, stuId]);
await q(`insert into marks (assignment_id, student_id, mark, released) values ($1, $2, 85, true), ($3, $2, 40, false)`, [handed, stuId, hidden]);

r = await call('S5', 'GET', '/api/dashboard');
const titles = (r.data?.upcoming || []).map(u => u.title);
check('student dashboard loads', r.status === 200 && r.data.role === 'student');
check('student sees work due, soonest first', JSON.stringify(titles) === JSON.stringify(['Late one', 'Essay 1', 'Quiz open', 'Quiz later']));
check('no drafts, far-off or handed-in work for students', !titles.some(t => ['Secret draft', 'Far away', 'Handed in', 'Draft quiz'].includes(t)));
check('no work from other courses', !titles.includes('ICT only'));
check('due this week counts 3', r.data.summary.due_this_week === 3 && r.data.summary.courses === 1);
const ec = r.data.courses[0];
check('course card shows tutorial progress 1 of 2', ec.code === 'EDU101' && ec.tutorials === 2 && ec.tutorials_done === 1);
check('course card shows next deadline', ec.next_due?.title === 'Essay 1');
check('new files shows only published ones', r.data.new_files.length === 1 && r.data.new_files[0].title === 'Reading list');
check('only released marks are shown', r.data.marks.length === 1 && r.data.marks[0].title === 'Handed in' && Number(r.data.marks[0].mark) === 85);

await q(`insert into submissions (assignment_id, student_id, url) values ($1, $2, 'https://example.com/essay')`, [essay, stuId]);
r = await call('S5', 'GET', '/api/dashboard');
check('handed-in work drops off the student list', !r.data.upcoming.some(u => u.title === 'Essay 1') && r.data.courses[0].next_due?.title === 'Far away');

r = await call('st10', 'GET', '/api/dashboard');
check('ICT301 student sees only ICT301 work', r.data.upcoming.length === 1 && r.data.upcoming[0].title === 'ICT only' && r.data.marks.length === 0);

r = await call('T5', 'GET', '/api/dashboard');
check('tutor dashboard loads', r.status === 200 && r.data.role === 'tutor' && r.data.courses.length === 1 && r.data.courses[0].class_size === 1);
check('tutor sees 1 waiting to be marked', r.data.summary.to_mark === 1 && r.data.to_mark[0].title === 'Essay 1' && r.data.to_mark[0].waiting === 1);
check('tutor sees drafts', r.data.drafts.map(x => x.title).sort().join('|') === 'Draft quiz|Secret draft|Tutorial draft');
check('tutor sees open quizzes and hand-in counts', r.data.summary.quizzes_open === 1 && r.data.upcoming.find(u => u.title === 'Essay 1')?.done === 1);
check('tutor course card counts tutorials', r.data.courses[0].tutorials_live === 2 && r.data.courses[0].tutorials_draft === 1);
check('tutor sees nothing from other courses', !r.data.upcoming.some(u => u.title === 'ICT only') && !r.data.drafts.some(x => x.code === 'ICT301'));
r = await call('n0', 'GET', '/api/dashboard');
check('ICT301 tutor sees ICT301 only', r.data.role === 'tutor' && r.data.courses.every(c => c.code === 'ICT301') && r.data.summary.to_mark === 0
  && r.data.upcoming.some(u => u.title === 'ICT only') && !r.data.upcoming.some(u => u.title === 'Essay 1'));
r = await call('nobody', 'GET', '/api/dashboard');
check('signed-out dashboard refused', r.status === 401);
r = await call('A', 'GET', '/api/dashboard');
check('admin panel session cannot read the site dashboard', r.status === 401);


// ===== Step 6: tutorials =====
const save = (jar, body, panel = 'site') => call(jar, 'POST', `/api/tutorial/save?panel=${panel}`, body);
const L = (title, content, extra = {}) => ({ step_type: 'lesson', title, content, ...extra });
const ACT = (title, prompt, extra = {}) => ({ step_type: 'activity', title, activity_prompt: prompt, ...extra });
r = await save('T5', { course_id: eduId, title: 'Week 3 tables', week_number: 3, status: 'draft',
  steps: [L('What is a table', 'Rows and columns.\n\n- one\n- two', { video_url: 'https://youtu.be/dQw4w9WgXcQ', image_url: 'https://example.com/a.png' }), ACT('Try it', 'Name two tables.')] });
check('tutor creates a draft tutorial', r.status === 200 && r.data.status === 'draft' && r.data.id);
const tut = r.data.id;
let row6 = (await q('select created_by, published_at from tutorials where id = $1', [tut])).rows[0];
check('creator stamped, no publish time on draft', row6.created_by === (await sid('tutor@eduflex.test')) && row6.published_at === null);
let stepRows = (await q('select id, position, video_url, image_url from tutorial_steps where tutorial_id = $1 order by position', [tut])).rows;
check('steps saved in order with a safe video address', stepRows.length === 2 && stepRows[0].video_url === 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' && stepRows[0].image_url === 'https://example.com/a.png');
r = await call('S5', 'GET', `/api/tutorials?panel=site&course_id=${eduId}`);
check('student cannot see the draft', r.status === 200 && !r.data.staff && !r.data.tutorials.some(t => t.id === tut));
r = await call('S5', 'GET', `/api/tutorial?panel=site&id=${tut}`);
check('student cannot open the draft directly', r.status === 404);
r = await save('T5', { course_id: eduId, title: 'Bad', status: 'draft', steps: [L('x', 'y', { video_url: 'https://evil.example/v' })] });
check('non-YouTube video refused', r.status === 400 && /YouTube or Vimeo/.test(r.data.error));
r = await save('T5', { course_id: eduId, title: 'Bad', status: 'draft', steps: [L('x', 'y', { image_url: 'http://example.com/a.png' })] });
check('non-https picture refused', r.status === 400 && /https/.test(r.data.error));
r = await save('T5', { course_id: eduId, title: 'Bad', status: 'draft', steps: [ACT('x', '')] });
check('activity without a question refused', r.status === 400 && /question/.test(r.data.error));
r = await save('T5', { course_id: eduId, title: 'Empty', status: 'published', steps: [] });
check('cannot publish with no steps', r.status === 400);
r = await save('T5', { course_id: eduId, title: '', status: 'draft', steps: [] });
check('title needed', r.status === 400);
r = await save('T5', { course_id: eduId, title: 'Too many', status: 'draft', steps: Array.from({ length: 41 }, (_, i) => L('s' + i, 'c')) });
check('more than 40 steps refused', r.status === 400);
r = await save('n0', { course_id: eduId, title: 'Sneaky', status: 'draft', steps: [L('a', 'b')] });
check('other course tutor cannot add a tutorial here', r.status === 404);
r = await save('n0', { id: tut, course_id: eduId, title: 'Hijack', status: 'draft', steps: [L('a', 'b')] });
check('other course tutor cannot edit it', r.status === 404 && (await q('select title from tutorials where id=$1', [tut])).rows[0].title === 'Week 3 tables');
r = await save('S5', { course_id: eduId, title: 'Student try', status: 'draft', steps: [L('a', 'b')] });
check('student cannot write a tutorial', r.status === 404);

// Publish, keeping step ids, swapping order
r = await save('T5', { id: tut, course_id: eduId, title: 'Week 3 tables', week_number: 3, status: 'published',
  steps: [L('What is a table', 'Rows and columns.', { id: stepRows[0].id }), ACT('Try it', 'Name two tables.', { id: stepRows[1].id }), L('Wrap up', 'Well done.')] });
check('tutor publishes with 3 steps', r.status === 200 && r.data.status === 'published' && r.data.removed_steps === 0);
row6 = (await q('select published_at from tutorials where id = $1', [tut])).rows[0];
check('publish time stamped', row6.published_at !== null);
r = await call('S5', 'GET', `/api/tutorials?panel=site&course_id=${eduId}`);
const listed = r.data.tutorials.find(t => t.id === tut);
check('student sees it, not started, 3 steps', listed && listed.steps === 3 && listed.my_status === null && listed.done === undefined);
r = await call('S5', 'GET', `/api/tutorial?panel=site&id=${tut}`);
check('student opens it with steps in order', r.status === 200 && r.data.steps.map(s => s.position).join() === '1,2,3' && r.data.progress === null && !r.data.staff);
const actStep = r.data.steps.find(s => s.step_type === 'activity').id;
r = await call('st10', 'GET', `/api/tutorial?panel=site&id=${tut}`);
check('student from another course cannot open it', r.status === 404);
r = await call('st10', 'POST', '/api/tutorial/answer?panel=site', { step_id: actStep, text: 'sneaky' });
check('student from another course cannot answer', r.status === 404);

// Progress and answers
r = await call('S5', 'POST', '/api/tutorial/progress?panel=site', { id: tut, position: 2 });
check('student progress saved at step 2', r.status === 200 && r.data.status === 'in_progress' && r.data.last_step_position === 2);
r = await call('S5', 'POST', '/api/tutorial/progress?panel=site', { id: tut, position: 99 });
check('step number kept within the tutorial', r.data.last_step_position === 3);
r = await call('S5', 'POST', '/api/tutorial/answer?panel=site', { step_id: actStep, text: '   ' });
check('empty answer refused', r.status === 400);
r = await call('S5', 'POST', '/api/tutorial/answer?panel=site', { step_id: actStep, text: 'students and courses' });
check('answer saved with time', r.status === 200 && r.data.submitted_at);
await call('S5', 'POST', '/api/tutorial/answer?panel=site', { step_id: actStep, text: 'students, courses and enrolments' });
r = await call('S5', 'POST', '/api/tutorial/answer?panel=site', { step_id: stepRows[0].id, text: 'not an activity' });
check('cannot answer a lesson step', r.status === 404);
r = await call('S5', 'GET', `/api/tutorial?panel=site&id=${tut}`);
check('latest answer comes back', r.data.answers.length === 1 && r.data.answers[0].response_text === 'students, courses and enrolments' && r.data.progress.last_step_position === 3);
r = await call('S5', 'POST', '/api/tutorial/progress?panel=site', { id: tut, complete: true });
check('student finishes', r.data.status === 'complete' && r.data.completed_at);
r = await call('S5', 'POST', '/api/tutorial/progress?panel=site', { id: tut, position: 1 });
check('finished stays finished when looking back', r.data.status === 'complete' && r.data.last_step_position === 1);
r = await call('T5', 'POST', '/api/tutorial/progress?panel=site', { id: tut, position: 1 });
check('tutor preview does not save progress', r.status === 403);
r = await call('T5', 'POST', '/api/tutorial/answer?panel=site', { step_id: actStep, text: 'x' });
check('tutor preview does not save answers', r.status === 403);
const sid2 = (await q("select student_id from tutorial_responses where step_id=$1 limit 1", [actStep])).rows[0].student_id;
check('answer belongs to the student', sid2 === stuId);

// Class view
r = await call('T5', 'GET', `/api/tutorials?panel=site&course_id=${eduId}`);
const tl = r.data.tutorials.find(t => t.id === tut);
check('tutor list shows 1 of 1 finished', r.data.staff && r.data.class_size === 1 && tl.done === 1 && tl.my_status === undefined);
check('tutor list includes drafts', r.data.tutorials.some(t => t.status === 'draft'));
r = await call('T5', 'GET', `/api/tutorial/class?panel=site&id=${tut}`);
check('tutor class view: student done with latest answer', r.status === 200 && r.data.students.length === 1 && r.data.students[0].status === 'complete'
  && r.data.activities.length === 1 && r.data.answers.length === 1 && r.data.answers[0].response_text === 'students, courses and enrolments');
r = await call('n0', 'GET', `/api/tutorial/class?panel=site&id=${tut}`);
check('other course tutor cannot see the class view', r.status === 404);
r = await call('S5', 'GET', `/api/tutorial/class?panel=site&id=${tut}`);
check('student cannot see the class view', r.status === 404);

// Removing a step removes its answers; keeping it keeps them
r = await save('T5', { id: tut, course_id: eduId, title: 'Week 3 tables v2', week_number: 3, status: 'published',
  steps: [L('Wrap up first', 'Moved.', { id: (await q('select id from tutorial_steps where tutorial_id=$1 and position=3', [tut])).rows[0].id }), L('What is a table', 'Rows.', { id: stepRows[0].id }), ACT('Try it', 'Name two tables.', { id: actStep })] });
check('reorder keeps the answers', r.status === 200 && (await q('select count(*)::int n from tutorial_responses where step_id=$1', [actStep])).rows[0].n === 2);
r = await save('T5', { id: tut, course_id: eduId, title: 'Week 3 tables v2', status: 'published', steps: [L('Only', 'One left.', { id: stepRows[0].id })] });
check('removing the activity step removes its answers', r.status === 200 && r.data.removed_steps === 2 && (await q('select count(*)::int n from tutorial_responses where step_id=$1', [actStep])).rows[0].n === 0);

// Admin panel
r = await call('A', 'GET', `/api/tutorials?panel=admin&course_id=${ictId}`);
check('admin lists any course', r.status === 200 && r.data.staff);
r = await save('A', { course_id: ictId, title: 'Admin tutorial', status: 'published', steps: [L('Hello', 'From the admin')] }, 'admin');
check('admin writes a tutorial for any course', r.status === 200 && r.data.status === 'published');
const adminTut = r.data.id;
r = await call('st10', 'GET', `/api/tutorials?panel=site&course_id=${ictId}`);
check('ICT301 student sees the admin tutorial', r.data.tutorials.some(t => t.id === adminTut));
r = await call('T5', 'GET', `/api/tutorials?panel=admin&course_id=${eduId}`);
check('site session cannot use admin panel tutorials', r.status === 401);
r = await call('A', 'POST', '/api/tutorial/remove?panel=admin', { id: adminTut });
check('admin deletes a tutorial', r.status === 200 && (await q('select count(*)::int n from tutorials where id=$1', [adminTut])).rows[0].n === 0);
r = await call('n0', 'POST', '/api/tutorial/remove?panel=site', { id: tut });
check('other course tutor cannot delete', r.status === 404);
r = await call('T5', 'POST', '/api/tutorial/remove?panel=site', { id: tut });
check('tutor deletes own tutorial with its progress', r.status === 200 && (await q('select count(*)::int n from tutorial_progress where tutorial_id=$1', [tut])).rows[0].n === 0);
r = await call('nobody', 'GET', `/api/tutorials?panel=site&course_id=${eduId}`);
check('signed-out tutorials refused', r.status === 401);
r = await call('S5', 'GET', '/api/tutorial?panel=site&id=not-a-uuid');
check('bad tutorial id is a plain not found', r.status === 404);

// ===== Step 7: assignments =====
const asave = (jar, body, panel = 'site') => call(jar, 'POST', `/api/assignment/save?panel=${panel}`, body);
const soon = new Date(Date.now() + 3 * 864e5).toISOString();
r = await asave('T5', { course_id: eduId, title: 'Report 1', brief: 'Write a **report**.\n\n- one\n- two', total_points: 50, due_at: soon, status: 'draft' });
check('tutor creates a draft assignment', r.status === 200 && r.data.status === 'draft' && r.data.id);
const rep = r.data.id;
r = await call('S5', 'GET', `/api/assignments?panel=site&course_id=${eduId}`);
check('student cannot see the draft assignment', r.status === 200 && !r.data.staff && !r.data.assignments.some(a => a.id === rep));
r = await call('S5', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('student cannot open the draft directly', r.status === 404);
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'https://drive.google.com/x' });
check('student cannot hand in to a draft', r.status === 404);
r = await asave('T5', { course_id: eduId, title: '', brief: 'x', total_points: 50, due_at: soon, status: 'draft' });
check('title needed', r.status === 400);
r = await asave('T5', { course_id: eduId, title: 'x', brief: 'x', total_points: 0, due_at: soon, status: 'draft' });
check('total marks must be 1 or more', r.status === 400 && /Total marks/.test(r.data.error));
r = await asave('T5', { course_id: eduId, title: 'x', brief: 'x', total_points: 2.5, due_at: soon, status: 'draft' });
check('total marks must be whole', r.status === 400);
r = await asave('T5', { course_id: eduId, title: 'x', brief: 'x', total_points: 10, due_at: 'next week', status: 'draft' });
check('due date needed', r.status === 400 && /due date/.test(r.data.error));
r = await asave('T5', { course_id: eduId, title: 'x', brief: '', total_points: 10, due_at: soon, status: 'published' });
check('cannot publish without a brief', r.status === 400 && /brief/.test(r.data.error));
r = await asave('n0', { course_id: eduId, title: 'Sneaky', brief: 'x', total_points: 10, due_at: soon, status: 'draft' });
check('other course tutor cannot add an assignment here', r.status === 404);
r = await asave('n0', { id: rep, course_id: eduId, title: 'Hijack', brief: 'x', total_points: 10, due_at: soon, status: 'draft' });
check('other course tutor cannot edit it', r.status === 404 && (await q('select title from assignments where id=$1', [rep])).rows[0].title === 'Report 1');
r = await asave('S5', { course_id: eduId, title: 'Student', brief: 'x', total_points: 10, due_at: soon, status: 'draft' });
check('student cannot set an assignment', r.status === 404);
r = await asave('T5', { id: rep, course_id: eduId, title: 'Report 1', brief: 'Write a **report**.', total_points: 50, due_at: soon, status: 'published' });
let a7 = (await q('select published_at, created_by from assignments where id=$1', [rep])).rows[0];
check('tutor publishes; publish time and creator stamped', r.status === 200 && r.data.status === 'published' && a7.published_at && a7.created_by === (await sid('tutor@eduflex.test')));
r = await call('S5', 'GET', `/api/assignments?panel=site&course_id=${eduId}`);
let mine = r.data.assignments.find(a => a.id === rep);
check('student sees it as to do', mine && mine.handed_in_at === null && mine.mark === null && mine.status === undefined);
check('student list hides the held-back mark', r.data.assignments.find(a => a.title === 'Marked but held back').mark === null && Number(r.data.assignments.find(a => a.title === 'Handed in').mark) === 85);
r = await call('S5', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('student opens the assignment', r.status === 200 && !r.data.staff && r.data.assignment.brief.includes('report') && r.data.submissions.length === 0 && r.data.mark === null);

// Handing in
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'http://drive.google.com/x' });
check('http link refused', r.status === 400 && /https/.test(r.data.error));
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'javascript:alert(1)' });
check('script link refused', r.status === 400);
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: '' });
check('empty link refused', r.status === 400);
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'https://drive.google.com/file/d/abc/view' });
check('student hands in a link, on time', r.status === 200 && r.data.late === false && r.data.url === 'https://drive.google.com/file/d/abc/view');
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'https://github.com/me/report' });
check('student hands in again', r.status === 200);
r = await call('S5', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('both links kept, newest first', r.data.submissions.length === 2 && r.data.submissions[0].url === 'https://github.com/me/report');
r = await call('T5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'https://x.example/y' });
check('tutor cannot hand in', r.status === 403);
r = await call('st10', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'https://x.example/y' });
check('student from another course cannot hand in', r.status === 404);
r = await call('st10', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('student from another course cannot open it', r.status === 404);
const lateId = (await q("select id from assignments where title = 'Late one'")).rows[0].id;
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: lateId, url: 'https://drive.google.com/late' });
check('hand-in after the due time is marked late', r.status === 200 && r.data.late === true);
r = await call('S5', 'GET', `/api/assignment/class?panel=site&id=${rep}`);
check('student cannot see the class hand-ins', r.status === 404);

// Marking
r = await call('T5', 'GET', `/api/assignment/class?panel=site&id=${rep}`);
let cs = r.data?.students?.[0];
check('tutor sees the newest link and hand-in count', r.status === 200 && r.data.students.length === 1 && cs.url === 'https://github.com/me/report' && cs.times === 2 && cs.late === false && cs.mark === null);
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 51, feedback: 'x' });
check('mark above the total refused', r.status === 400 && /more than the total/.test(r.data.error));
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: -1 });
check('negative mark refused', r.status === 400);
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 40.555 });
check('three decimal places refused', r.status === 400);
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: await sid('s10@example.com'), mark: 10 });
check('cannot mark a student not in the class', r.status === 400 && /isn’t in this class/.test(r.data.error));
r = await call('n0', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 10 });
check('other course tutor cannot mark', r.status === 404);
r = await call('S5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 50 });
check('student cannot mark themselves', r.status === 404);
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 42.5, feedback: 'Good **structure**.' });
check('tutor saves a mark, held back by default', r.status === 200 && Number(r.data.mark) === 42.5 && r.data.released === false);
let mk = (await q('select marked_by, marked_at from marks where assignment_id=$1', [rep])).rows[0];
check('marker stamped', mk.marked_by === (await sid('tutor@eduflex.test')));
r = await call('S5', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('student cannot see the mark before release', r.data.mark === null);
r = await call('S5', 'GET', '/api/dashboard');
check('held mark not on student dashboard', !r.data.marks.some(m => m.title === 'Report 1'));
r = await call('T5', 'GET', `/api/assignments?panel=site&course_id=${eduId}`);
let tl7 = r.data.assignments.find(a => a.id === rep);
check('tutor list counts hand-ins, marked and held', r.data.staff && tl7.handed_in === 1 && tl7.marked === 1 && tl7.held === 1 && r.data.class_size === 1);
r = await call('T5', 'GET', '/api/dashboard');
check('marked work leaves the to-mark list', !r.data.to_mark.some(a => a.id === rep));
await new Promise(res => setTimeout(res, 20));
r = await call('n0', 'POST', '/api/assignment/release?panel=site', { id: rep, released: true });
check('other course tutor cannot release', r.status === 404);
r = await call('T5', 'POST', '/api/assignment/release?panel=site', { id: rep, released: true });
check('tutor releases marks', r.status === 200 && r.data.changed === 1);
let mk2 = (await q('select marked_by, marked_at, released from marks where assignment_id=$1', [rep])).rows[0];
check('releasing keeps who marked it and when', mk2.released && +mk2.marked_at === +mk.marked_at && mk2.marked_by === mk.marked_by);
r = await call('S5', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('student sees mark and feedback after release', Number(r.data.mark?.mark) === 42.5 && r.data.mark.feedback === 'Good **structure**.');
r = await call('S5', 'GET', '/api/dashboard');
check('released mark on student dashboard', r.data.marks.some(m => m.title === 'Report 1'));
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 45, feedback: 'Updated' });
check('changing a released mark keeps it released', r.status === 200 && r.data.released === true);
r = await call('S5', 'POST', '/api/assignment/submit?panel=site', { id: rep, url: 'https://github.com/me/report-v2' });
r = await call('T5', 'GET', `/api/assignment/class?panel=site&id=${rep}`);
check('new link after marking is flagged', r.data.students[0].newer_than_mark === true && r.data.students[0].times === 3);
r = await asave('T5', { id: rep, course_id: eduId, title: 'Report 1', brief: 'b', total_points: 40, due_at: soon, status: 'published' });
check('total cannot drop below an existing mark', r.status === 400 && /can’t be less than 45/.test(r.data.error));
r = await call('T5', 'POST', '/api/assignment/release?panel=site', { id: rep, released: false });
r = await call('S5', 'GET', `/api/assignment?panel=site&id=${rep}`);
check('tutor can hide marks again', r.data.mark === null);
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: '' });
check('clearing a mark removes it', r.status === 200 && r.data.cleared && (await q('select count(*)::int n from marks where assignment_id=$1', [rep])).rows[0].n === 0);
r = await call('T5', 'POST', '/api/assignment/mark?panel=site', { id: rep, student_id: stuId, mark: 30 });

// Admin panel
r = await call('A', 'GET', `/api/assignments?panel=admin&course_id=${ictId}`);
check('admin lists any course', r.status === 200 && r.data.staff);
r = await asave('A', { course_id: ictId, title: 'Admin assignment', brief: 'Do it', total_points: 20, due_at: soon, status: 'published' }, 'admin');
check('admin sets an assignment for any course', r.status === 200 && r.data.status === 'published');
const adminAsg = r.data.id;
r = await call('st10', 'POST', '/api/assignment/submit?panel=site', { id: adminAsg, url: 'https://onedrive.live.com/x' });
check('ICT301 student hands in to it', r.status === 200);
r = await call('A', 'POST', '/api/assignment/mark?panel=admin', { id: adminAsg, student_id: await sid('s10@example.com'), mark: 18 });
check('admin marks it', r.status === 200);
r = await call('A', 'GET', `/api/assignment/class?panel=admin&id=${rep}`);
check('admin sees any class', r.status === 200 && r.data.students.length === 1);
r = await call('T5', 'GET', `/api/assignments?panel=admin&course_id=${eduId}`);
check('site session cannot use admin panel assignments', r.status === 401);
r = await call('A', 'POST', '/api/assignment/remove?panel=admin', { id: adminAsg });
check('admin deletes an assignment with its hand-ins and marks', r.status === 200 && (await q('select count(*)::int n from submissions where assignment_id=$1', [adminAsg])).rows[0].n === 0);
r = await call('n0', 'POST', '/api/assignment/remove?panel=site', { id: rep });
check('other course tutor cannot delete', r.status === 404);
r = await call('S5', 'POST', '/api/assignment/remove?panel=site', { id: rep });
check('student cannot delete', r.status === 404 && (await q('select count(*)::int n from assignments where id=$1', [rep])).rows[0].n === 1);
r = await call('nobody', 'GET', `/api/assignments?panel=site&course_id=${eduId}`);
check('signed-out assignments refused', r.status === 401);
r = await call('S5', 'GET', '/api/assignment?panel=site&id=not-a-uuid');
check('bad assignment id is a plain not found', r.status === 404);
check('marks changes recorded in the audit trail', (await q("select count(*)::int n from audit_log where target_table = 'marks'")).rows[0].n >= 3);
r = await call('T5', 'POST', '/api/assignment/remove?panel=site', { id: rep });
check('tutor deletes own assignment', r.status === 200 && (await q('select count(*)::int n from marks where assignment_id=$1', [rep])).rows[0].n === 0);
for (const p of ['/assignment.html', '/assignment-edit.html', '/admin/assignment.html', '/admin/assignment-edit.html', '/assets/assignments.js', '/assets/assignments.css']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

// ===== Step 8: quizzes and gradebook =====
const qsave = (jar, body, panel = 'site') => call(jar, 'POST', `/api/quiz/save?panel=${panel}`, body);
const hrs = h => new Date(Date.now() + h * 3600e3).toISOString();
const Qs = [
  { prompt: 'What is 2 + 2?', options: ['3', '4', '5'], correct: 1 },
  { prompt: 'Capital of Australia?', options: ['Sydney', 'Canberra'], correct: 1 },
  { prompt: 'Pick the colour', options: ['Red', 'Blue', 'Green', 'Yellow'], correct: 0 },
];
const qbase = { course_id: eduId, title: 'Week 1 check', instructions: 'Answer all three.', opens_at: hrs(-1), closes_at: hrs(48), time_limit_minutes: 20 };
r = await qsave('T5', { ...qbase, status: 'draft', questions: Qs });
check('tutor saves a quiz draft with questions', r.status === 200 && r.data.status === 'draft');
const qz = r.data.id;
r = await qsave('T5', { ...qbase, title: '' , questions: Qs });
check('quiz needs a title', r.status === 400 && /title/.test(r.data.error));
r = await qsave('T5', { ...qbase, closes_at: hrs(-2), questions: Qs });
check('quiz must close after it opens', r.status === 400 && /close after/.test(r.data.error));
r = await qsave('T5', { ...qbase, questions: [{ prompt: 'x', options: ['only one'], correct: 0 }] });
check('a question needs at least 2 answers', r.status === 400 && /2, 3 or 4/.test(r.data.error));
r = await qsave('T5', { ...qbase, questions: [{ prompt: 'x', options: ['a', 'A'], correct: 0 }] });
check('same answer twice refused', r.status === 400 && /same answer twice/.test(r.data.error));
r = await qsave('T5', { ...qbase, questions: [{ prompt: 'x', options: ['a', 'b'], correct: 5 }] });
check('right answer must be ticked', r.status === 400 && /tick the right answer/.test(r.data.error));
r = await qsave('T5', { ...qbase, status: 'published', questions: [] });
check('cannot publish an empty quiz', r.status === 400 && /at least one question/.test(r.data.error));
r = await qsave('T5', { ...qbase, time_limit_minutes: 999, questions: Qs });
check('time limit over 300 refused', r.status === 400 && /300/.test(r.data.error));
r = await qsave('n0', { ...qbase, questions: Qs });
check('tutor of another course cannot add a quiz', r.status === 404);
r = await qsave('S5', { ...qbase, questions: Qs });
check('student cannot add a quiz', r.status === 404);
r = await qsave('n0', { ...qbase, id: qz, questions: Qs });
check('tutor of another course cannot change the quiz', r.status === 404);
r = await call('S5', 'GET', `/api/quiz?panel=site&id=${qz}`);
check('student cannot see a draft quiz', r.status === 404);
r = await call('T5', 'GET', `/api/quiz?panel=site&id=${qz}`);
check('tutor sees questions with right answers', r.status === 200 && r.data.questions.length === 3 && r.data.questions.every(x => x.correct_option_id) && r.data.locked === false);
const keyOf = n => r.data.questions[n].correct_option_id;
const optsOf = n => r.data.questions[n].options.map(o => o.id);
const qids = r.data.questions.map(x => x.id);
const right = [keyOf(0), keyOf(1), keyOf(2)];
const wrong2 = optsOf(1).find(o => o !== keyOf(1));
r = await qsave('T5', { ...qbase, id: qz, status: 'published', questions: Qs });
check('tutor publishes the quiz', r.status === 200 && r.data.status === 'published');
r = await call('T5', 'GET', `/api/quiz?panel=site&id=${qz}`);
const qids2 = r.data.questions.map(x => x.id), right2 = r.data.questions.map(x => x.correct_option_id);
const wrongB = r.data.questions[1].options.map(o => o.id).find(o => o !== right2[1]);
check('saving again rewrites questions before anyone starts', qids2.length === 3 && !qids2.includes(qids[0]));
r = await call('S5', 'GET', `/api/quizzes?panel=site&course_id=${eduId}`);
let sq = r.data?.quizzes?.find(z => z.id === qz);
check('student sees the published quiz in the course list', r.status === 200 && !r.data.staff && sq && sq.tries === 0 && !sq.running);
check('student list hides drafts', !r.data.quizzes.some(z => z.title === 'Draft quiz'));
r = await call('S5', 'GET', `/api/quiz?panel=site&id=${qz}`);
check('student sees quiz intro without answers', r.status === 200 && r.data.quiz.questions === 3 && r.data.running === null && r.data.review === null && !JSON.stringify(r.data).includes(right2[0]));
r = await call('T5', 'POST', '/api/quiz/start?panel=site', { id: qz });
check('tutor cannot start a quiz', r.status === 403);
r = await call('S5', 'POST', '/api/quiz/start?panel=site', { id: qz });
const run = r.data?.running;
check('student starts the quiz', r.status === 200 && run.questions.length === 3 && run.attempt_number === 1 && run.deadline);
check('running quiz never sends right answers', !JSON.stringify(r.data).includes('correct'));
check('deadline is the time limit', Math.abs(new Date(run.deadline) - new Date(run.started_at) - 20 * 60e3) < 2000);
r = await call('S5', 'POST', '/api/quiz/start?panel=site', { id: qz });
check('starting again carries on the same try', r.data?.running?.id === run.id);
const att = run.id;
r = await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: att, question_id: qids2[0], option_id: right2[0] });
check('answer saves', r.status === 200 && r.data.ok);
r = await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: att, question_id: qids2[0], option_id: right2[1] });
check('answer from another question refused', r.status === 400);
r = await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: att, question_id: qids2[1], option_id: wrongB });
r = await call('st10', 'POST', '/api/quiz/answer?panel=site', { attempt_id: att, question_id: qids2[2], option_id: right2[2] });
check('another student cannot answer in my try', r.status >= 400);
r = await call('S5', 'GET', `/api/quiz?panel=site&id=${qz}`);
check('saved answers come back after a reload', r.data.running?.answers?.[qids2[0]] === right2[0] && r.data.running.answers[qids2[1]] === wrongB);
r = await call('T5', 'GET', `/api/quizzes?panel=site&course_id=${eduId}`);
check('tutor sees one student in progress', r.data.staff && r.data.quizzes.find(z => z.id === qz).in_progress === 1);
r = await qsave('T5', { ...qbase, id: qz, status: 'published', questions: Qs });
check('questions locked once a student started', r.status === 400 && /can’t change now/.test(r.data.error));
r = await qsave('T5', { ...qbase, id: qz, status: 'published', title: 'Week 1 check (updated)' });
check('details can still change after start', r.status === 200);
r = await call('S5', 'POST', '/api/quiz/submit?panel=site', { attempt_id: att });
check('submit marks straight away: 1 of 3', r.status === 200 && r.data.score === 1 && r.data.max_score === 3);
r = await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: att, question_id: qids2[2], option_id: right2[2] });
check('cannot change answers after finishing', r.status === 400);
r = await call('S5', 'POST', '/api/quiz/start?panel=site', { id: qz });
check('one try only', r.status === 400 && /already done/.test(r.data.error));
r = await call('S5', 'GET', `/api/quiz?panel=site&id=${qz}`);
check('no right answers before the quiz closes', r.data.review === null && r.data.attempts.length === 1);
check('every question marked on finish, blanks included', (await q("select count(*)::int n from quiz_attempt_answers where attempt_id=$1 and is_correct is not null", [att])).rows[0].n === 3);
r = await call('S5', 'POST', '/api/quiz/retake?panel=site', { id: qz, student_id: stuId });
check('student cannot allow own retake', r.status === 404);
r = await call('T5', 'POST', '/api/quiz/retake?panel=site', { id: qz, student_id: stuId });
check('tutor allows another try', r.status === 200 && r.data.ok);
r = await call('T5', 'POST', '/api/quiz/retake?panel=site', { id: qz, student_id: stuId });
check('second allow is refused while one waits', r.status === 400);
r = await call('S5', 'GET', `/api/quizzes?panel=site&course_id=${eduId}`);
check('student sees retake allowed', r.data.quizzes.find(z => z.id === qz).retake === true);
r = await call('S5', 'POST', '/api/quiz/start?panel=site', { id: qz });
check('student starts try 2', r.status === 200 && r.data.running.attempt_number === 2);
const att2 = r.data.running.id;
for (let i = 0; i < 3; i++) await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: att2, question_id: qids2[i], option_id: right2[i] });
r = await call('S5', 'POST', '/api/quiz/submit?panel=site', { attempt_id: att2 });
check('try 2 scores 3 of 3', r.data.score === 3);
r = await call('S5', 'GET', `/api/quizzes?panel=site&course_id=${eduId}`);
sq = r.data.quizzes.find(z => z.id === qz);
check('best try counts', sq.score === 3 && sq.max_score === 3 && sq.tries === 2 && !sq.retake);
r = await call('T5', 'GET', `/api/quiz/class?panel=site&id=${qz}`);
const crow = r.data?.students?.find(x => x.id === stuId);
check('class results show best score and tries', r.status === 200 && crow.score === 3 && crow.tries === 2);
check('per-question stats count submitted tries', r.data.questions[1].answered === 2 && r.data.questions[1].right === 1);
r = await call('n0', 'GET', `/api/quiz/class?panel=site&id=${qz}`);
check('other course tutor cannot see results', r.status === 404);
r = await call('S5', 'GET', `/api/quiz/class?panel=site&id=${qz}`);
check('student cannot see class results', r.status === 404);
// Review after close
await q("update quizzes set closes_at = now() - interval '1 minute' where id=$1", [qz]);
r = await call('S5', 'GET', `/api/quiz?panel=site&id=${qz}`);
check('review with right answers after the quiz closes', r.data.review?.attempt_number === 2 && r.data.review.questions.every(x => x.correct && x.chosen === x.correct));
// Time limit runs out
r = await qsave('T5', { ...qbase, title: 'Timed', time_limit_minutes: 5, status: 'published', questions: Qs.slice(0, 2) });
const tq = r.data.id;
r = await call('S5', 'POST', '/api/quiz/start?panel=site', { id: tq });
const tatt = r.data.running.id;
await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: tatt, question_id: r.data.running.questions[0].id, option_id: r.data.running.questions[0].options[0].id });
await q("update quiz_attempts set started_at = now() - interval '10 minutes' where id=$1", [tatt]);
r = await call('S5', 'POST', '/api/quiz/answer?panel=site', { attempt_id: tatt, question_id: qids2[0], option_id: null });
check('late answer refused', r.status === 400);
r = await call('S5', 'GET', `/api/quizzes?panel=site&course_id=${eduId}`);
const tr = (await q('select submitted_at, started_at, score, max_score from quiz_attempts where id=$1', [tatt])).rows[0];
check('time up: try handed in automatically', tr.submitted_at && tr.max_score === 2 && Math.abs(tr.submitted_at - tr.started_at - 5 * 60e3) < 2000);
check('time up: shows as done in the list', r.data.quizzes.find(z => z.id === tq).tries === 1);
// Not enrolled / not open
r = await call('st10', 'POST', '/api/quiz/start?panel=site', { id: tq });
check('student in another course cannot start', r.status >= 400 && r.status !== 200);
const later = (await q("select id from quizzes where title='Quiz later'")).rows[0].id;
r = await call('S5', 'GET', `/api/quiz?panel=site&id=${later}`);
check('questions hidden before the quiz opens', r.status === 200 && r.data.quiz.questions === 0);
r = await call('S5', 'POST', '/api/quiz/start?panel=site', { id: later });
check('cannot start before it opens', r.status === 400);
// Gradebook
r = await call('T5', 'GET', `/api/gradebook?panel=site&course_id=${eduId}`);
const held = (await q("select id from assignments where title='Marked but held back'")).rows[0].id;
check('staff gradebook lists quizzes and assignments', r.status === 200 && r.data.staff && r.data.items.some(i => i.kind === 'quiz' && i.id === qz && i.out_of === 3) && r.data.items.some(i => i.kind === 'assignment'));
check('staff gradebook shows held marks as not released', r.data.grades.some(g => g.item === held && g.released === false));
check('staff gradebook has best quiz score', r.data.grades.some(g => g.item === qz && g.student_id === stuId && g.got === 3));
r = await call('S5', 'GET', `/api/gradebook?panel=site&course_id=${eduId}`);
check('student gradebook is only theirs', r.status === 200 && !r.data.staff && r.data.students.length === 1 && r.data.students[0].id === stuId);
check('student gradebook hides held marks', !r.data.grades.some(g => g.item === held) && r.data.grades.every(g => g.released));
check('student gradebook has their quiz score', r.data.grades.some(g => g.item === qz && g.got === 3));
r = await call('st10', 'GET', `/api/gradebook?panel=site&course_id=${eduId}`);
check('student of another course cannot open this gradebook', r.status === 404);
r = await call('S5', 'GET', '/api/dashboard');
check('quiz score on student dashboard', r.data.marks.some(m => m.title.startsWith('Week 1 check')));
// Admin panel
r = await call('A', 'GET', `/api/quizzes?panel=admin&course_id=${ictId}`);
check('admin lists quizzes for any course', r.status === 200 && r.data.staff);
r = await qsave('A', { ...qbase, course_id: ictId, title: 'Admin quiz', status: 'published', questions: Qs }, 'admin');
check('admin writes a quiz for any course', r.status === 200);
const aq = r.data.id;
r = await call('A', 'GET', `/api/gradebook?panel=admin&course_id=${eduId}`);
check('admin sees any gradebook', r.status === 200 && r.data.staff);
r = await call('T5', 'GET', `/api/quizzes?panel=admin&course_id=${eduId}`);
check('site session cannot use admin quizzes', r.status === 401);
r = await call('nobody', 'GET', `/api/quizzes?panel=site&course_id=${eduId}`);
check('signed-out quizzes refused', r.status === 401);
r = await call('A', 'POST', '/api/quiz/remove?panel=admin', { id: aq });
check('admin deletes a quiz', r.status === 200);
r = await call('S5', 'POST', '/api/quiz/remove?panel=site', { id: qz });
check('student cannot delete a quiz', r.status === 404);
r = await call('T5', 'POST', '/api/quiz/remove?panel=site', { id: tq });
check('tutor deletes a quiz with its tries', r.status === 200 && (await q('select count(*)::int n from quiz_attempts where quiz_id=$1', [tq])).rows[0].n === 0);
check('quiz changes in the audit trail', (await q("select count(*)::int n from audit_log where target_table in ('quizzes','quiz_retakes')")).rows[0].n >= 3);
for (const p of ['/quiz.html', '/quiz-edit.html', '/gradebook.html', '/admin/quiz.html', '/admin/quiz-edit.html', '/admin/gradebook.html', '/assets/quizzes.js', '/assets/quizzes.css']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

// ===== Admin dashboard (v2) =====
r = await call('A', 'GET', '/api/admin/overview?panel=admin');
check('admin dashboard numbers load', r.status === 200 && r.data.people.students >= 1 && r.data.people.tutors >= 1 && Array.isArray(r.data.per_course) && r.data.activity.length === 14 && r.data.content.tutorials_live >= 0);
check('dashboard counts match the database', r.data.enrolments === (await q('select count(*)::int n from enrolments')).rows[0].n && r.data.courses.active === (await q('select count(*)::int n from courses where not is_archived')).rows[0].n);
for (const t of ['tutorial', 'assignment', 'quiz']) { r = await call('A', 'GET', '/api/admin/content?type=' + t + '&panel=admin'); check('admin sees every ' + t, r.status === 200 && Array.isArray(r.data.items) && r.data.type === t && r.data.courses.length >= 1); }
r = await call('S5', 'GET', '/api/admin/overview?panel=site');
check('a student cannot read the admin dashboard numbers', r.status === 403 || r.status === 401);
r = await call('T5', 'GET', '/api/admin/content?type=quiz&panel=site');
check('a tutor cannot read the admin content list', r.status === 403 || r.status === 401);
for (const p of ['/admin/content.html', '/assets/admin-dashboard.js', '/assets/admin-shell.css']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

// ===== Sample data (made-up tutors, students and courses) =====
r = await call('A', 'GET', '/api/admin/sample-data?panel=admin');
check('sample data starts not loaded', r.status === 200 && r.data.loaded === false);
r = await call('S5', 'POST', '/api/admin/sample-data?panel=site');
check('a student cannot load sample data', r.status === 403 || r.status === 401);
const beforeSample = (await q('select count(*)::int n from profiles')).rows[0].n;
r = await call('A', 'POST', '/api/admin/sample-data?panel=admin');
check('admin loads sample data', r.status === 200 && r.data.counts.tutors === 10 && r.data.counts.students === 48 && r.data.counts.courses === 17 && r.data.accounts.length === 58);
check('sample data adds hand-ins, marks, quiz tries and sign-ins', r.data.counts.handins > 50 && r.data.counts.attempts > 30 && (await q(`select count(*)::int n from marks m join profiles p on p.id = m.student_id where p.email like '%@sample.eduflex.test'`)).rows[0].n > 20 && (await q(`select count(*)::int n from login_attempts where email like '%@sample.eduflex.test'`)).rows[0].n > 30);
check('some sample courses have two quizzes, and there are 23 in all', (await q("select count(*)::int n from quizzes where course_id in (select id from courses where trimester='T1 2027 (sample)')")).rows[0].n === 23 && (await q("select count(*)::int n from (select course_id from quizzes where course_id in (select id from courses where trimester='T1 2027 (sample)') group by course_id having count(*) = 2) x")).rows[0].n === 6);
check('sample hand-ins are dated around the deadline, mostly on time', (await q("select count(*) filter (where x.submitted_at <= a.due_at)::int ok, count(*)::int n from submissions x join assignments a on a.id = x.assignment_id join courses c on c.id = a.course_id where c.trimester = 'T1 2027 (sample)'")).rows.every(r => r.n > 0 && r.ok / r.n > 0.8));
{ const ov = await call('A', 'GET', '/api/admin/overview?panel=admin');
  check('dashboard lists students who may need help', ov.status === 200 && Array.isArray(ov.data.at_risk) && ov.data.at_risk.length > 0 && ov.data.at_risk.every(x => x.missed > 0 || x.quiz_pct < 50));
  check('dashboard lists work due soon with hand-in counts', Array.isArray(ov.data.upcoming) && ov.data.upcoming.length > 0 && ov.data.upcoming.every(u => u.done <= u.enrolled));
  check('dashboard shows 14 days of sign-ins', ov.data.logins.length === 14 && ov.data.logins.some(d => d.n > 0));
  const tv = await call('T5', 'GET', '/api/admin/overview?panel=admin');
  check('tutor cannot read the admin dashboard', tv.status === 401 || tv.status === 403); }
const sd = r.data;
check('sample people are in the database', (await q("select count(*)::int n from profiles where email like '%@sample.eduflex.test'")).rows[0].n === 58 && (await q('select count(*)::int n from profiles')).rows[0].n === beforeSample + 58);
check('every sample course has 4 tutorials, 4 lectures, work, quizzes and class links', (await q("select count(*)::int n from courses c where c.trimester = 'T1 2027 (sample)' and (select count(*) from tutorials where course_id=c.id) = 4 and (select count(*) from assignments where course_id=c.id) = 2 and (select count(*) from quizzes where course_id=c.id) between 1 and 2 and (select count(*) from materials where course_id=c.id and link_url is not null) = 7 and (select count(*) from materials where course_id=c.id and title like 'Lecture %') = 4 and exists (select 1 from course_instructors where course_id=c.id)")).rows[0].n === 17);
check('every sample quiz question has a right answer', (await q("select count(*)::int n from quiz_questions qq where qq.quiz_id in (select id from quizzes where course_id in (select id from courses where trimester='T1 2027 (sample)')) and exists (select 1 from quiz_answer_keys k join quiz_options o on o.id = k.correct_option_id and o.position = 1 where k.question_id = qq.id)")).rows[0].n === 69);
check('sample students are in five courses each', (await q("select count(*)::int n from (select student_id from enrolments where course_id in (select id from courses where trimester='T1 2027 (sample)') and student_id in (select id from profiles where email like '%@sample.eduflex.test') group by student_id having count(*) = 5) x")).rows[0].n === 48);
check('real students and tutors are put into sample courses too', (await q("select count(*)::int n from profiles p where p.role = 'student' and p.is_active and p.email not like '%@sample.eduflex.test' and (select count(*) from enrolments e join courses c on c.id = e.course_id where e.student_id = p.id and c.trimester = 'T1 2027 (sample)') <> 5")).rows[0].n === 0 && (await q("select count(*)::int n from profiles p where p.role = 'instructor' and p.is_active and p.email not like '%@sample.eduflex.test' and not exists (select 1 from course_instructors ci join courses c on c.id = ci.course_id where ci.instructor_id = p.id and c.trimester = 'T1 2027 (sample)')")).rows[0].n === 0);
check('empty real courses get starter tutorials, lectures, assignments and a quiz', (await q("select count(*)::int n from courses c where not c.is_archived and c.trimester <> 'T1 2027 (sample)' and ((select count(*) from tutorials where course_id = c.id) = 0 or (select count(*) from assignments where course_id = c.id) = 0 or (select count(*) from quizzes where course_id = c.id) = 0 or (select count(*) from materials where course_id = c.id and title like 'Lecture %') = 0)")).rows[0].n === 0 && (await q('select count(*)::int n from private.sample_fill')).rows[0].n > 0);
{ const before = (await q('select count(*)::int n from tutorials')).rows[0].n;
  const f2 = await call('A', 'POST', '/api/admin/sample-data/fill?panel=admin', {});
  check('filling again adds nothing to courses that already have content', f2.status === 200 && f2.data.filled.courses === 0 && (await q('select count(*)::int n from tutorials')).rows[0].n === before);
  check('a student cannot fill courses', [401, 403].includes((await call('S5', 'POST', '/api/admin/sample-data/fill', {})).status)); }
{ const pp = await call('S5', 'GET', '/api/portal');
  check('portal home shows sample announcements meant for students', pp.status === 200 && pp.data.announcements.length >= 4 && pp.data.announcements.every(n => n.audience !== 'tutors'));
  console.log('DEBUG consult', JSON.stringify(pp.data.consultations.slice(0,2)), pp.data.due_soon, JSON.stringify((await q("select count(*)::int n from consultations")).rows));
check('portal home shows the student\'s own tutors\' consultation times', pp.data.consultations.length >= 1 && pp.data.consultations.every(c => c.link_url.startsWith('https://')) && typeof pp.data.due_soon === 'number');
  const tp = await call('T5', 'GET', '/api/portal');
  check('tutors see tutor announcements but not student-only ones', tp.status === 200 && tp.data.announcements.some(n => n.audience === 'tutors') && tp.data.announcements.every(n => n.audience !== 'students'));
  check('portal needs a sign-in', (await call('nobody', 'GET', '/api/portal')).status === 401);
  const na = await call('A', 'POST', '/api/admin/announcements?panel=admin', { title: 'Test notice', body: 'Hello everyone', audience: 'everyone' });
  check('admin posts an announcement', na.status === 200 && (await call('S5', 'GET', '/api/portal')).data.announcements[0].title === 'Test notice');
  check('a student cannot post announcements', [401, 403].includes((await call('S5', 'POST', '/api/admin/announcements', { title: 'x', body: 'y' })).status));
  check('a student cannot write announcements straight to the database', await asStudentCannotInsert());
  check('admin removes the announcement', (await call('A', 'POST', '/api/admin/announcements/delete?panel=admin', { id: na.data.id })).status === 200);
  const tl = await call('A', 'GET', '/api/admin/consultations?panel=admin');
  const bad = await call('A', 'POST', '/api/admin/consultations?panel=admin', { tutor_id: tl.data.tutors[0].id, day_name: 'Monday', starts_at: '11:00', ends_at: '10:00', link_url: 'https://x.example.com' });
  check('consultation end must be after start', bad.status === 400);
  const http = await call('A', 'POST', '/api/admin/consultations?panel=admin', { tutor_id: tl.data.tutors[0].id, day_name: 'Monday', starts_at: '10:00', ends_at: '11:00', link_url: 'javascript:alert(1)' });
  check('consultation link must be https', http.status === 400);
  const ok = await call('A', 'POST', '/api/admin/consultations?panel=admin', { tutor_id: tl.data.tutors[0].id, day_name: 'Monday', starts_at: '10:00', ends_at: '11:00', link_url: 'https://meet.example.com/x' });
  check('admin adds and removes a consultation time', ok.status === 200 && (await call('A', 'POST', '/api/admin/consultations/delete?panel=admin', { id: ok.data.id })).status === 200); }
const sStu = sd.accounts.find(a => a.role === 'student'), sTut = sd.accounts.find(a => a.role === 'tutor');
r = await call('SS', 'POST', '/api/auth/sign-in', { email: sStu.email, password: sStu.password, panel: 'site' });
check('a sample student can sign in with the password from the list', r.status === 200);
r = await call('ST', 'POST', '/api/auth/sign-in', { email: sTut.email, password: sTut.password, panel: 'site' });
check('a sample tutor can sign in with the password from the list', r.status === 200);
r = await call('A', 'POST', '/api/admin/sample-data?panel=admin');
{ const pw2 = await call('A', 'POST', '/api/admin/sample-data/passwords?panel=admin', {});
  check('admin can make new passwords for all sample accounts', pw2.status === 200 && pw2.data.accounts.length === 58 && pw2.data.accounts.every(a => a.password.length >= 12));
  const st2 = pw2.data.accounts.find(a => a.role === 'student');
  const sg = await call('s2new', 'POST', '/api/auth/sign-in', { email: st2.email, password: st2.password, panel: 'site' });
  check('a sample student can sign in with the new password', sg.status === 200);
  const bad = await call('S5', 'POST', '/api/admin/sample-data/passwords', {});
  check('a student cannot reset sample passwords', bad.status === 401 || bad.status === 403); }
check('sample data cannot be loaded twice', r.status === 409);
r = await call('A', 'GET', '/api/admin/sample-data?panel=admin');
check('sample data shows as loaded', r.data.loaded === true && r.data.people === 58 && r.data.courses === 17);
r = await call('A', 'POST', '/api/admin/sample-data/remove?panel=admin');
check('admin removes sample data', r.status === 200 && r.data.courses === 17 && r.data.people === 58);
check('removal leaves the real data alone', (await q('select count(*)::int n from profiles')).rows[0].n === beforeSample && (await q("select count(*)::int n from courses where trimester = 'T1 2027 (sample)'")).rows[0].n === 0);
check('removal takes the starter content back out of real courses', (await q('select count(*)::int n from private.sample_fill')).rows[0].n === 0);
check('removal clears sample announcements', (await q('select count(*)::int n from announcements where is_sample')).rows[0].n === 0);
check('removal clears sample sign-ins', (await q("select count(*)::int n from login_attempts where email like '%@sample.eduflex.test'")).rows[0].n === 0);
r = await call('SS2', 'POST', '/api/auth/sign-in', { email: sStu.email, password: sStu.password, panel: 'site' });
check('a removed sample account cannot sign in', r.status !== 200);
{ const { seedOnce } = await import('./app/scripts/seed-sample.js');
  const { getPool } = await import('./app/lib/db.js');
  const first = await seedOnce(getPool());
  const c1 = (await q("select (select count(*) from courses where trimester='T1 2027 (sample)')::int c, (select count(*) from tutorials t join courses c on c.id=t.course_id where c.trimester='T1 2027 (sample)')::int t, (select count(*) from materials m join courses c on c.id=m.course_id where c.trimester='T1 2027 (sample)' and m.title like 'Lecture %')::int l")).rows[0];
  check('deploy step fills an empty site with sample courses, tutorials and lectures', first.startsWith('added') && c1.c === 17 && c1.t === 68 && c1.l === 68);
  const second = await seedOnce(getPool());
  check('deploy step adds sample data only once', second.startsWith('already') && (await q("select count(*)::int n from courses where trimester='T1 2027 (sample)'")).rows[0].n === 17);
  await call('A', 'POST', '/api/admin/sample-data/remove?panel=admin', {});
  check('after removing, the next deploy does not add it back', (await seedOnce(getPool())).startsWith('already') && (await q("select count(*)::int n from courses where trimester='T1 2027 (sample)'")).rows[0].n === 0); }
for (const p of ['/admin/sample.html', '/assets/admin-sample.js', '/portal.html', '/assets/portal.js', '/assets/portal.css', '/admin/announcements.html', '/assets/admin-announcements.js']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

// ===== Calendar =====
const calMonth = new Date().toISOString().slice(0, 7);
r = await call('S5', 'GET', '/api/calendar?month=' + calMonth + '&panel=site');
check('student calendar loads', r.status === 200 && r.data.role === 'student' && Array.isArray(r.data.items) && r.data.month === calMonth);
r = await call('S5', 'GET', '/api/calendar?month=not-a-month');
check('a bad month falls back to this month', r.status === 200 && r.data.month === new Date().toISOString().slice(0, 7));
r = await call('T5', 'GET', '/api/calendar?month=' + calMonth);
check('tutor calendar loads', r.status === 200 && r.data.role === 'tutor');
r = await call('nobody', 'GET', '/api/calendar?month=' + calMonth);
check('calendar needs a sign-in', r.status === 401);
for (const p of ['/assets/calendar.js', '/index.html']) { const x = await fetch(base + p); check('page ' + p, x.status === 200); }

console.log(`\n${pass} passed, ${fail} failed`);
server.close(); await sock.stop(); process.exit(0);
