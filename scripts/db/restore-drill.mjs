#!/usr/bin/env node
/**
 * Restore drill: prove a backup can be restored and matches the live database.
 *
 *   1. pick the newest backup in BACKUP_DIR (or the file given), check its sha256 manifest
 *   2. create a scratch database <db>_drill_<stamp> in the same cluster
 *   3. [openssl decrypt] → pg_restore into the scratch database
 *   4. compare every table of the application, in every schema: row count and an order-independent
 *      checksum. A new module's tables are covered the day its migration lands; nothing is listed here
 *   5. drop the scratch database (keep it with --keep) and print a JSON report; exit 1 on any mismatch
 *
 * Usage: node scripts/db/restore-drill.mjs [backup-file] [--keep]
 * Needs: the owner role may create databases (true for the development and CI clusters); a role that
 * bypasses row-level security for the comparison (the superuser owner in development and CI; on a
 * hosted cluster use a comparison role with BYPASSRLS). Same environment as scripts/db/backup.mjs.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { backupSettings, databaseOf, runShell, sha256File, shq, stamp, withDatabase } from './lib.mjs';

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const given = args.find((a) => !a.startsWith('--'));
const s = backupSettings();
const database = databaseOf(s.ownerUrl);
const started = Date.now();

// 1. the backup and its manifest
const file =
  given ??
  readdirSync(s.dir)
    .filter((f) => /\.dump(\.enc)?$/.test(f))
    .map((f) => path.join(s.dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!file || !existsSync(file)) {
  console.error('no backup file found; run scripts/db/backup.mjs first');
  process.exit(2);
}
const encrypted = file.endsWith('.enc');
if (encrypted && !s.passphrase) {
  console.error('BACKUP_PASSPHRASE is required to restore an encrypted backup');
  process.exit(2);
}
const manifest = `${file}.sha256`;
const expectedSha = existsSync(manifest) ? readFileSync(manifest, 'utf8').split(/\s+/)[0] : null;
const actualSha = await sha256File(file);
if (expectedSha && expectedSha !== actualSha) {
  console.error(`sha256 mismatch for ${file}: manifest ${expectedSha}, file ${actualSha}`);
  process.exit(1);
}

// 2. scratch database
const scratch = `${database}_drill_${stamp().toLowerCase()}`;
const admin = new pg.Client({ connectionString: s.ownerUrl });
await admin.connect();
await admin.query(`CREATE DATABASE "${scratch}" TEMPLATE template0 ENCODING 'UTF8'`);

let report;
try {
  // 3. restore
  const source = encrypted ? `openssl ${s.cipher} -d -pass env:BACKUP_PASSPHRASE -in ${shq(file)}` : `cat ${shq(file)}`;
  const restore = `${s.execPrefix} pg_restore --no-password --no-owner --role=${databaseOwnerRole(s.ownerUrl)} --exit-on-error --dbname=${shq(withDatabase(s.toolUrl, scratch))}`.trim();
  const restoreStarted = Date.now();
  const { code, stderr } = await runShell(`${source} | ${restore}`);
  if (code !== 0) throw new Error(stderr.trim() || `pg_restore exited with ${code}`);
  const restoreMs = Date.now() - restoreStarted;

  // 4. compare
  const live = new pg.Client({ connectionString: s.ownerUrl });
  const restored = new pg.Client({ connectionString: withDatabase(s.ownerUrl, scratch) });
  await live.connect();
  await restored.connect();
  try {
    // Everything but PostgreSQL's own schemas: core, catalogue, inventory, purchase, the migration list, and whatever comes next.
    const tables = (
      await live.query(`SELECT table_schema, table_name FROM information_schema.tables
                        WHERE table_type = 'BASE TABLE' AND table_schema <> 'information_schema' AND table_schema NOT LIKE 'pg\\_%'
                        ORDER BY 1, 2`)
    ).rows;
    const rows = [];
    for (const { table_schema, table_name } of tables) {
      const q = `SELECT count(*)::int AS n, md5(coalesce(string_agg(md5(t::text), '' ORDER BY md5(t::text)), '')) AS sum FROM "${table_schema}"."${table_name}" t`;
      const [a, b] = await Promise.all([live.query(q), restored.query(q)]);
      rows.push({
        table: `${table_schema}.${table_name}`,
        live: a.rows[0].n,
        restored: b.rows[0].n,
        match: a.rows[0].n === b.rows[0].n && a.rows[0].sum === b.rows[0].sum,
      });
    }
    const mismatches = rows.filter((r) => !r.match);
    report = {
      ok: mismatches.length === 0,
      file,
      sha256: actualSha,
      manifestChecked: Boolean(expectedSha),
      scratchDatabase: scratch,
      kept: keep,
      tables: rows.length,
      rowsCompared: rows.reduce((n, r) => n + r.live, 0),
      mismatches: mismatches.map((r) => r.table),
      restoreMs,
      totalMs: Date.now() - started,
    };
    for (const r of rows) console.error(`${r.match ? 'ok      ' : 'MISMATCH'} ${r.table.padEnd(34)} live ${String(r.live).padStart(6)}  restored ${String(r.restored).padStart(6)}`);
  } finally {
    await live.end();
    await restored.end();
  }
} finally {
  // 5. clean up
  if (!keep) await admin.query(`DROP DATABASE IF EXISTS "${scratch}" WITH (FORCE)`);
  await admin.end();
}

console.log(JSON.stringify(report));
process.exit(report.ok ? 0 : 1);

/** The role objects are restored as: the owner role from the URL. */
function databaseOwnerRole(url) {
  return decodeURIComponent(new URL(url).username);
}
