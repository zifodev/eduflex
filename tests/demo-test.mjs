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
const q = (s, p) => db.query(s, p);
// The user would do this in the Neon SQL editor with their own passwords; here made-up local values.
const pw = { admin: 'LocalAdmin' + '0001', tutor: 'LocalTutor' + '0002', student: 'LocalStud' + '00003' };
for (const k of Object.keys(pw)) await q('select private.set_password($1,$2)', [`${k}@eduflex.test`, pw[k]]);
const demo = fsm.readFileSync('./app/db/demo/demo-content.sql', 'utf8');
await db.exec(demo); await db.exec(demo);
const n = await q("select count(*)::int n from courses where code = 'DEMO101'");
check('demo course added once', n.rows[0].n === 1);
let r = await call('s', 'POST', '/api/auth/sign-in', { email: 'student@eduflex.test', password: pw.student, panel: 'site' });
r = await call('s', 'GET', '/api/auth/me?panel=site');
const d = r.data.courses?.find(c => c.code === 'DEMO101');
check('student sees DEMO101 with tutor', d && d.tutors === 'Daniel Reyes');
r = await call('s', 'GET', `/api/tutorials?panel=site&course_id=${d.id}`);
check('two tutorials', (r.data.tutorials || []).length === 2);
const tid = r.data.tutorials[0].id;
r = await call('s', 'GET', `/api/tutorial?panel=site&id=${tid}`);
check('tutorial has 3 steps', r.status === 200 && (r.data.steps?.length === 3 || r.data.tutorial?.steps === 3));
r = await call('s', 'GET', `/api/assignments?panel=site&course_id=${d.id}`);
check('two assignments', (r.data.assignments || []).length === 2);
r = await call('s', 'GET', `/api/quizzes?panel=site&course_id=${d.id}`);
const z = r.data.quizzes?.[0];
check('quiz open for student', z && z.title === 'HTML basics check');
r = await call('s', 'GET', `/api/quiz?panel=site&id=${z.id}`);
check('quiz detail loads', r.status === 200);
console.log(JSON.stringify(r.data).slice(0, 300));
r = await call('s', 'GET', '/api/dashboard?panel=site');
check('dashboard ok', r.status === 200);
r = await call('t', 'POST', '/api/auth/sign-in', { email: 'tutor@eduflex.test', password: pw.tutor, panel: 'site' });
r = await call('t', 'GET', `/api/gradebook?panel=site&course_id=${d.id}`);
check('tutor gradebook loads', r.status === 200);
const kq = await q("select count(*)::int n from quiz_answer_keys k join quiz_questions x on x.id = k.question_id join quizzes z on z.id = x.quiz_id where z.title = 'HTML basics check'");
check('5 answer keys', kq.rows[0].n === 5);
for (const p of ['/help.html', '/404.html', '/favicon.svg', '/']) { const x = await fetch(base + p); check('serves ' + p, x.status === 200); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
