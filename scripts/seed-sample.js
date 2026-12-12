// Runs on every deploy, after the database set-up. The first time it runs on a site that has no sample data,
// it adds the sample courses, tutorials, lectures, assignments, quizzes, tutors and students (see lib/sample-data.js),
// so the site never looks empty. It only ever does this once: if an admin later removes the sample data, it stays removed.
// Sample accounts get random passwords nobody knows; the admin can give them new ones on the Sample data page.
// Any problem here is logged and skipped, so it can never stop a deploy.
import { getPool } from '../lib/db.js';
import { loadSampleData, linkRealAccounts, addSamplePortal, fillEmptyCourses } from '../lib/sample-load.js';

export async function seedOnce(pool) {
  const marker = async t => { await pool.query(`create table if not exists private.${t} (done_at timestamptz not null default now())`); return (await pool.query(`select count(*)::int n from private.${t}`)).rows[0].n > 0; };
  const mark = t => pool.query(`insert into private.${t} default values`);
  const { rows: [admin] } = await pool.query("select id from profiles where role = 'admin' order by created_at limit 1");
  if (!admin) return 'no admin account yet, skipping';
  const s = { user_id: admin.id, aal: 'aal2' };
  if (!(await marker('sample_autoload'))) {
    const { counts } = await loadSampleData(s);
    await mark('sample_autoload'); await marker('sample_autoload_real'); await mark('sample_autoload_real'); await marker('sample_autoload_portal'); await mark('sample_autoload_portal'); await marker('sample_autoload_fill2'); await mark('sample_autoload_fill2');
    return 'added ' + JSON.stringify(counts);
  }
  // Sites filled by an earlier version: add the newer parts once, if the sample courses are still there.
  const { rows: [c] } = await pool.query("select count(*)::int n from courses where trimester = 'T1 2027 (sample)'");
  const done = [];
  if (c.n && !(await marker('sample_autoload_real'))) { done.push('real accounts linked ' + JSON.stringify(await linkRealAccounts(s))); await mark('sample_autoload_real'); }
  if (c.n && !(await marker('sample_autoload_portal'))) { done.push('portal added ' + JSON.stringify(await addSamplePortal(s))); await mark('sample_autoload_portal'); }
  if (c.n && !(await marker('sample_autoload_fill2'))) { done.push('empty real courses filled ' + JSON.stringify(await fillEmptyCourses(s))); await mark('sample_autoload_fill2'); }
  return done.length ? 'already added once; ' + done.join('; ') : 'already added once, skipping';
}

if ((process.argv[1] || '').endsWith('seed-sample.js')) {
  if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
  const pool = getPool();
  try { console.log('sample data:', await seedOnce(pool)); }
  catch (e) { console.error('sample data: skipped because of an error:', e.message); }
  finally { await pool.end(); }
}
