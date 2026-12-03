// Runs the real migration files against a real Postgres engine (PGlite, in memory),
// with small stand-ins for the parts Supabase provides (auth schema, roles, realtime).
// Schedule files (pg_cron) are skipped: PGlite has no scheduler.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'supabase', 'migrations');
const SCHEDULE_FILES = /^$/; // (the schedule is set up by a function now, see 030_schedule_setup.sql)

const SUPABASE_STUB = `
  create extension if not exists pgcrypto;
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique,
    raw_user_meta_data jsonb not null default '{}'::jsonb,
    raw_app_meta_data jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
  );
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create publication supabase_realtime;
`;

export const migrationFiles = () => readdirSync(MIGRATIONS).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();

export async function freshDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  return db;
}

// Runs migrations whose number is in [from, to]. Each file runs in one go, like the Supabase SQL editor.
export async function migrate(db, { from = 1, to = 999 } = {}) {
  for (const f of migrationFiles()) {
    const n = Number(f.slice(0, 3));
    if (n < from || n > to || SCHEDULE_FILES.test(f)) continue;
    try {
      await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
    } catch (e) {
      throw new Error(`${f}: ${e.message}`);
    }
  }
}

// appMeta = what only the service key can set, e.g. { plinkmind_company: true } for a company the owner creates
export async function addUser(db, email, meta = {}, appMeta = {}) {
  const r = await db.query('insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ($1, $2, $3) returning id', [email, JSON.stringify(meta), JSON.stringify(appMeta)]);
  return r.rows[0].id;
}

// Runs fn as a signed-in user (role "authenticated" with their id), so row level security applies.
export async function asUser(db, userId, fn) {
  return await db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; set local request.jwt.claim.sub = '${userId}';`);
    return await fn(tx);
  });
}

// Runs fn the way the edge functions do: service role, no signed-in user.
export async function asService(db, fn) {
  return await db.transaction(async (tx) => {
    await tx.exec(`set local role service_role; set local request.jwt.claim.sub = '';`);
    return await fn(tx);
  });
}

export const rows = async (q, sql, params = []) => (await q.query(sql, params)).rows;
