#!/usr/bin/env node
/**
 * Apply SQL migrations from infra/db/migrations in file-name order, once each.
 * Runs as the owner role (DATABASE_OWNER_URL). Forward-only, one transaction per file.
 *
 * Usage: node scripts/db/migrate.mjs            (applies pending migrations)
 *        node scripts/db/migrate.mjs --status   (lists applied and pending)
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(here, '../../infra/db/migrations');
const url = process.env.DATABASE_OWNER_URL;
if (!url) {
  console.error('DATABASE_OWNER_URL is not set (see .env.example)');
  process.exit(2);
}
const statusOnly = process.argv.includes('--status');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const applied = new Set((await client.query('SELECT name FROM public.schema_migrations')).rows.map((r) => r.name));
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`applied  ${file}`);
      continue;
    }
    if (statusOnly) {
      console.log(`pending  ${file}`);
      continue;
    }
    const sqlText = readFileSync(path.join(dir, file), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sqlText);
      await client.query('INSERT INTO public.schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`applied  ${file}`);
    } catch (err) {
      await client.query('ROLLBACK');
      console.error(`failed   ${file}: ${err.message}`);
      process.exitCode = 1;
      break;
    }
  }
} finally {
  await client.end();
}
