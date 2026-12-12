// Runs on every deploy, after the database set-up. The first time it runs on a site that has no sample data,
// it adds the sample courses, tutorials, lectures, assignments, quizzes, tutors and students (see lib/sample-data.js),
// so the site never looks empty. It only ever does this once: if an admin later removes the sample data, it stays removed.
// Sample accounts get random passwords nobody knows; the admin can give them new ones on the Sample data page.
// Any problem here is logged and skipped, so it can never stop a deploy.
import { getPool } from '../lib/db.js';
import { loadSampleData, linkRealAccounts } from '../lib/sample-load.js';

export async function seedOnce(pool) {
  await pool.query('create table if not exists private.sample_autoload (done_at timestamptz not null default now())');
  const { rows: [m] } = await pool.query('select count(*)::int n from private.sample_autoload');
  if (m.n) {
    // Sites filled before real accounts were linked: link them once now, if the sample courses are still there.
    await pool.query('create table if not exists private.sample_autoload_real (done_at timestamptz not null default now())');
    const { rows: [r] } = await pool.query('select count(*)::int n from private.sample_autoload_real');
    const { rows: [c] } = await pool.query("select count(*)::int n from courses where trimester = 'T1 2027 (sample)'");
    const { rows: [a] } = await pool.query("select id from profiles where role = 'admin' order by created_at limit 1");
    if (r.n || !c.n || !a) return 'already added once, skipping';
    const linked = await linkRealAccounts({ user_id: a.id, aal: 'aal2' });
    await pool.query('insert into private.sample_autoload_real default values');
    return 'already added once; put real accounts into sample courses ' + JSON.stringify(linked);
  }
  const { rows: [admin] } = await pool.query("select id from profiles where role = 'admin' order by created_at limit 1");
  if (!admin) return 'no admin account yet, skipping';
  const { counts } = await loadSampleData({ user_id: admin.id, aal: 'aal2' });
  await pool.query('insert into private.sample_autoload default values');
  await pool.query('create table if not exists private.sample_autoload_real (done_at timestamptz not null default now())');
  await pool.query('insert into private.sample_autoload_real default values');
  return 'added ' + JSON.stringify(counts);
}

if ((process.argv[1] || '').endsWith('seed-sample.js')) {
  if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
  const pool = getPool();
  try { console.log('sample data:', await seedOnce(pool)); }
  catch (e) { console.error('sample data: skipped because of an error:', e.message); }
  finally { await pool.end(); }
}
