// Database connection. Works with any PostgreSQL host (Neon, Supabase, Render, Railway...) through DATABASE_URL.
import pg from 'pg';

let pool;
export function getPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    pool = new pg.Pool({ connectionString: url, max: 5, ssl: local ? false : { rejectUnauthorized: true } });
  }
  return pool;
}
export function setPool(p) { pool = p; } // used by tests

// Run code as the server itself (sign-in checks, sessions). Not limited by the security rules.
export async function asServer(sql, params = []) {
  return (await getPool().query(sql, params)).rows;
}

// Run code as the signed-in person. The database's security rules decide what they can see and change.
export async function asUser(session, fn) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.user_id', $1, true), set_config('app.aal', $2, true)",
      [session?.user_id ?? '', session?.aal ?? 'aal1']);
    await client.query('set local role eduflex_app');
    const out = await fn((sql, params = []) => client.query(sql, params).then(r => r.rows));
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// Admin-only jobs that touch login secrets (new accounts, new passwords, unlocking). Runs as the server,
// but records who the admin is, so the database checks they really are a verified admin and logs the change.
export async function asAdminServer(session, fn) {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.user_id', $1, true), set_config('app.aal', $2, true)",
      [session.user_id, session.aal]);
    const out = await fn((sql, params = []) => client.query(sql, params).then(r => r.rows));
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
