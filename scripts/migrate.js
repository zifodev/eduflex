// Sets up or updates the database tables. Safe to run more than once: each file runs only once.
import fs from 'node:fs';
import path from 'node:path';
import { getPool } from '../lib/db.js';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'db', 'migrations');
if (process.env.DATABASE_URL_UNPOOLED) process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED; // direct connection for set-up
const pool = getPool();
const client = await pool.connect();
try {
  await client.query('create schema if not exists private');
  await client.query('create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await client.query('select name from private.schema_migrations')).rows.map(r => r.name));
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) { console.log('already done:', f); continue; }
    await client.query('begin');
    try {
      await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await client.query('insert into private.schema_migrations (name) values ($1)', [f]);
      await client.query('commit');
      console.log('applied:', f);
    } catch (e) {
      await client.query('rollback');
      console.error('FAILED:', f, e.message);
      process.exitCode = 1;
      break;
    }
  }
} finally {
  client.release();
  await pool.end();
}
