#!/usr/bin/env node
/**
 * Logical backup of the platform database.
 *
 *   pg_dump (custom format, compressed) → [openssl AES-256 when BACKUP_PASSPHRASE is set] → BACKUP_DIR/<db>-<stamp>.dump[.enc]
 *   plus <file>.sha256 and a JSON summary on stdout.
 *
 * Environment (see .env.example): DATABASE_OWNER_URL, BACKUP_DIR, BACKUP_PASSPHRASE,
 * BACKUP_EXEC_PREFIX (run pg_dump through e.g. "docker exec -i wso-postgres"),
 * BACKUP_TOOL_DATABASE_URL (the URL as seen from where pg_dump runs),
 * BACKUP_UPLOAD_CMD (optional shell command run after the file is written; "$FILE" is the path).
 *
 * This is the first layer (daily logical dumps, encrypted, verified by scripts/db/restore-drill.mjs).
 * Point-in-time recovery (WAL archiving, RPO 15 minutes) is configured on the host once chosen (OD-008).
 */
import { createWriteStream, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { backupSettings, databaseOf, runShell, sha256File, shq, stamp } from './lib.mjs';

const s = backupSettings();
mkdirSync(s.dir, { recursive: true });
const database = databaseOf(s.ownerUrl);
const encrypted = Boolean(s.passphrase);
const file = path.join(s.dir, `${database}-${stamp()}.dump${encrypted ? '.enc' : ''}`);

const dump = `${s.execPrefix} pg_dump --format=custom --compress=6 --no-password --dbname=${shq(s.toolUrl)}`.trim();
const command = encrypted ? `${dump} | openssl ${s.cipher} -pass env:BACKUP_PASSPHRASE` : dump;

const started = Date.now();
const out = createWriteStream(file);
const written = new Promise((resolve, reject) => out.on('finish', resolve).on('error', reject));
const { code, stderr } = await runShell(command, { stdout: out }); // the pipe ends `out` when pg_dump's stdout closes
if (!out.writableEnded) out.end();
await written;
if (code !== 0) {
  console.error(stderr.trim() || `backup pipeline exited with ${code}`);
  process.exit(1);
}

const sha256 = await sha256File(file);
writeFileSync(`${file}.sha256`, `${sha256}  ${path.basename(file)}\n`);

if (process.env.BACKUP_UPLOAD_CMD) {
  const upload = await runShell(process.env.BACKUP_UPLOAD_CMD, { env: { FILE: file } });
  if (upload.code !== 0) {
    console.error(`upload failed: ${upload.stderr.trim()}`);
    process.exit(1);
  }
}

console.log(
  JSON.stringify({
    ok: true,
    database,
    file,
    bytes: statSync(file).size,
    sha256,
    encrypted,
    durationMs: Date.now() - started,
    uploaded: Boolean(process.env.BACKUP_UPLOAD_CMD),
  }),
);
