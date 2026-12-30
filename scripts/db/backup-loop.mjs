#!/usr/bin/env node
/**
 * The tile's backup service (infra/casaos/docker-compose.yml, service `backup`):
 *
 *   - one encrypted backup every BACKUP_INTERVAL_HOURS (default 24), the first one soon after start
 *   - backups older than BACKUP_KEEP_DAYS (default 14) are removed; the newest three are always kept
 *   - every BACKUP_DRILL_EVERY_DAYS (default 7) the newest backup is restored into a scratch
 *     database and compared with the live one, table by table (scripts/db/restore-drill.mjs)
 *
 * State is kept in BACKUP_DIR/status.json, so a restart does not repeat a backup that is still fresh.
 * `--check` is the container's health check: it fails when the last backup is too old or failed,
 * or the last restore drill failed. `--once` runs one cycle and exits (CI and the runbook).
 *
 * Backups in BACKUP_DIR are on this server only. Copying that folder to another place is a
 * separate job of the server (Docs/Operations/Runbooks/Deployment.md).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.BACKUP_DIR || 'backups';
const statusFile = path.join(dir, 'status.json');
const hours = (name, fallback) => Number(process.env[name] ?? fallback) * 3600 * 1000;
const intervalMs = hours('BACKUP_INTERVAL_HOURS', 24);
const keepMs = hours('BACKUP_KEEP_DAYS', 14) * 24;
const drillEveryMs = hours('BACKUP_DRILL_EVERY_DAYS', 7) * 24;
const ALWAYS_KEEP = 3;

const readStatus = () => {
  try {
    return JSON.parse(readFileSync(statusFile, 'utf8'));
  } catch {
    return {};
  }
};
const writeStatus = (status) => {
  // Written beside and renamed, so a reader never sees half a file.
  writeFileSync(`${statusFile}.tmp`, `${JSON.stringify(status, null, 2)}\n`);
  renameSync(`${statusFile}.tmp`, statusFile);
};
const age = (iso) => (iso ? Date.now() - Date.parse(iso) : Infinity);
const log = (event, detail = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), service: 'backup', event, ...detail }));

/** Run one of the scripts beside this file; its last line of output is its JSON report. */
function run(script, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(here, script), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => {
      let report = null;
      try {
        report = JSON.parse(out.trim().split('\n').pop());
      } catch {
        // no report: the error text below says why
      }
      resolve({ ok: code === 0, report, error: code === 0 ? null : (err.trim().split('\n').pop() || `exit ${code}`).slice(0, 300) });
    });
  });
}

function prune() {
  const dumps = readdirSync(dir)
    .filter((f) => /\.dump(\.enc)?$/.test(f))
    .map((f) => ({ file: path.join(dir, f), at: statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  const removed = [];
  for (const dump of dumps.slice(ALWAYS_KEEP)) {
    if (Date.now() - dump.at < keepMs) continue;
    unlinkSync(dump.file);
    if (existsSync(`${dump.file}.sha256`)) unlinkSync(`${dump.file}.sha256`);
    removed.push(path.basename(dump.file));
  }
  return { kept: dumps.length - removed.length, removed };
}

async function cycle() {
  const status = readStatus();
  if (age(status.lastBackupAt) >= intervalMs || status.lastBackupOk === false) {
    const backup = await run('backup.mjs');
    status.lastBackupOk = backup.ok;
    status.lastBackupError = backup.error;
    if (backup.ok) {
      status.lastBackupAt = new Date().toISOString();
      status.lastBackupFile = path.basename(backup.report?.file ?? '');
      status.lastBackupBytes = backup.report?.bytes ?? null;
      const pruned = prune();
      status.backupsKept = pruned.kept;
      log('backup', { ok: true, file: status.lastBackupFile, bytes: status.lastBackupBytes, encrypted: backup.report?.encrypted, kept: pruned.kept, removed: pruned.removed.length });
    } else {
      log('backup', { ok: false, error: backup.error });
    }
    writeStatus(status);
  }
  if (status.lastBackupOk && age(status.lastDrillAt) >= drillEveryMs) {
    const drill = await run('restore-drill.mjs');
    status.lastDrillAt = new Date().toISOString();
    status.lastDrillOk = drill.ok;
    status.lastDrillError = drill.error;
    status.lastDrillTables = drill.report?.tables ?? null;
    status.lastDrillRows = drill.report?.rowsCompared ?? null;
    log('restore-drill', { ok: drill.ok, tables: status.lastDrillTables, rows: status.lastDrillRows, mismatches: drill.report?.mismatches ?? null, error: drill.error });
    writeStatus(status);
  }
  return readStatus();
}

if (process.argv.includes('--check')) {
  const status = readStatus();
  // A backup may be late by two hours before the tile is called unhealthy; a new tile gets its first one within minutes.
  const fresh = age(status.lastBackupAt) < intervalMs + 2 * 3600 * 1000;
  const healthy = status.lastBackupOk === true && fresh && status.lastDrillOk !== false;
  if (!healthy) console.error(JSON.stringify({ healthy, lastBackupAt: status.lastBackupAt ?? null, lastBackupOk: status.lastBackupOk ?? null, lastDrillOk: status.lastDrillOk ?? null }));
  process.exit(healthy ? 0 : 1);
}

mkdirSync(dir, { recursive: true });
if (!process.env.BACKUP_PASSPHRASE) {
  console.error('BACKUP_PASSPHRASE is not set: the tile does not write backups that anyone with the disk could read');
  process.exit(2);
}
if (process.argv.includes('--once')) {
  const status = await cycle();
  process.exit(status.lastBackupOk && status.lastDrillOk !== false ? 0 : 1);
}

log('started', { everyHours: intervalMs / 3600000, keepDays: keepMs / 86400000, drillEveryDays: drillEveryMs / 86400000 });
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => ((stopping = true), process.exit(0)));
while (!stopping) {
  try {
    await cycle();
  } catch (error) {
    log('error', { error: String(error?.message ?? error).slice(0, 300) });
  }
  await new Promise((resolve) => setTimeout(resolve, 5 * 60 * 1000));
}
