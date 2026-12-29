/** Shared helpers for the backup and restore scripts. */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { spawn } from 'node:child_process';

/** sha256 of a file as hex. */
export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Run a shell pipeline (sh -c). stdout can be piped to a writable; stderr is
 * collected and returned. Resolves with { code, stderr }.
 */
export function runShell(command, { stdout, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('sh', ['-c', command], { stdio: ['ignore', stdout ? 'pipe' : 'inherit', 'pipe'], env: { ...process.env, ...env } });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d.toString()));
    if (stdout) child.stdout.pipe(stdout);
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

/** Replace the database name in a postgres:// URL. */
export function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

/** Database name from a postgres:// URL. */
export function databaseOf(url) {
  return new URL(url).pathname.replace(/^\//, '');
}

/** Compact UTC timestamp for file and database names: 20261229T154500Z. */
export function stamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Settings shared by both scripts, read from the environment (see .env.example). */
export function backupSettings() {
  const ownerUrl = process.env.DATABASE_OWNER_URL;
  if (!ownerUrl) {
    console.error('DATABASE_OWNER_URL is not set (see .env.example)');
    process.exit(2);
  }
  return {
    ownerUrl,
    /** The URL as seen by pg_dump/pg_restore, which may run inside the database container. */
    toolUrl: process.env.BACKUP_TOOL_DATABASE_URL || ownerUrl,
    /** Prefix for pg_dump/pg_restore, e.g. "docker exec -i wso-postgres" when the client tools live in the container. */
    execPrefix: process.env.BACKUP_EXEC_PREFIX || '',
    dir: process.env.BACKUP_DIR || 'backups',
    passphrase: process.env.BACKUP_PASSPHRASE || '',
    /** openssl enc options: AES-256-CBC with PBKDF2; integrity comes from the sha256 manifest. */
    cipher: 'enc -aes-256-cbc -pbkdf2 -iter 200000 -salt',
  };
}

/** Quote a value for sh. */
export function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}
