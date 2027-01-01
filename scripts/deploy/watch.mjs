#!/usr/bin/env node
/**
 * One look at a Webshopify One tile, and a message to a phone when something is wrong (ADR-046). Meant to be started
 * every two minutes by the server's own timer (Docs/Operations/Runbooks/Deployment.md). It only reads: it restarts nothing.
 *
 *   node scripts/deploy/watch.mjs                     the production tile (infra/casaos/.env)
 *   node scripts/deploy/watch.mjs --env-file <f>      another tile
 *   --no-public                                       do not ask the public address (a tile that has none)
 *   --test                                            send one message, to see that it arrives
 *
 * Looks at: the tile's six services, how often each was started again, the public address, and the room on the disks of
 * the database and of the backups. Messages go to a Telegram bot when the settings file names one (WSO_ALERT_TELEGRAM_TOKEN and
 * WSO_ALERT_TELEGRAM_CHAT); without them they are only printed. A message names services and never a shop or a person.
 * It cannot report that the whole server is down: only something outside the server can (OD-021).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decide } from './watch-rules.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const at = args.indexOf('--env-file');
const envFile = path.resolve(root, at >= 0 ? args[at + 1] : 'infra/casaos/.env');
if (!existsSync(envFile)) {
  console.error(`${path.relative(root, envFile)} does not exist`);
  process.exit(2);
}
const settings = Object.fromEntries(
  readFileSync(envFile, 'utf8')
    .split('\n')
    .filter((line) => /^WSO_[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
);
const id = settings.WSO_APP_ID || 'webshopify-one';
const docker = (...argv) => spawnSync('docker', argv, { encoding: 'utf8', timeout: 20_000 });

async function send(text) {
  console.log(text);
  const { WSO_ALERT_TELEGRAM_TOKEN: token, WSO_ALERT_TELEGRAM_CHAT: chat } = settings;
  if (!token || !chat) return true;
  try {
    const answer = await fetch(`${settings.WSO_ALERT_TELEGRAM_URL || 'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (answer.ok) return true;
    console.error(`The message was not taken: ${answer.status}`);
  } catch (error) {
    // The address holds the bot's token: only the kind of error is printed.
    console.error(`The message could not be sent: ${error.name}`);
  }
  return false;
}

if (args.includes('--test')) {
  if (!settings.WSO_ALERT_TELEGRAM_TOKEN || !settings.WSO_ALERT_TELEGRAM_CHAT) console.error('No bot is named in the settings file: the message is only printed.');
  process.exit((await send(`${id}: this is a test. Messages about the tile arrive here.`)) ? 0 : 1);
}

const problems = {};
const restarts = {};
const list = docker('ps', '-aq', '--filter', `label=com.docker.compose.project=${id}`);
if (list.status !== 0) problems.docker = 'Docker does not answer';
else {
  const ids = list.stdout.split('\n').filter(Boolean);
  const containers = ids.length ? JSON.parse(docker('inspect', ...ids).stdout || '[]') : [];
  for (const service of ['gateway', 'web', 'api', 'engine', 'postgres', 'backup']) {
    const c = containers.find((x) => x.Config.Labels['com.docker.compose.service'] === service);
    if (!c) problems[service] = `${service} is not there`;
    else {
      restarts[service] = { id: c.Id, count: c.RestartCount };
      if (c.State.Status !== 'running') problems[service] = `${service} is not running (${c.State.Status})`;
      else if (c.State.Health?.Status === 'unhealthy') problems[service] = service === 'backup' ? 'the last backup or its restore drill failed or is late' : `${service} is unhealthy`;
    }
  }
}
// How many reports of websites wait for a person (ADR-053): their number, and nothing of what they say.
const asked = docker('exec', `${id}-postgres-1`, 'psql', '-U', 'wso_owner', '-d', 'webshopify_one', '-Atc', 'SELECT count(*) FROM sites.report WHERE handled_at IS NULL');
const waiting = Number(asked.stdout);
if (asked.status === 0 && waiting > 0) problems.reports = `reports of a website wait to be read: ${waiting}`;
if (!args.includes('--no-public')) {
  const host = settings.WSO_PUBLIC_HOST || 'one.webshopify.in';
  const answer = await fetch(`https://${host}/api/v1/health/ready`, { signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? null : `answers ${r.status}`), () => 'does not answer');
  if (answer) problems.public = `https://${host} ${answer}`;
}
const dockerRoot = docker('info', '-f', '{{.DockerRootDir}}').stdout.trim();
for (const [key, what, dir] of [['disk', "the database's disk", dockerRoot], ['backupDisk', "the backups' disk", settings.WSO_BACKUP_DIR]]) {
  if (!dir || !existsSync(dir)) continue;
  const disk = statfsSync(dir);
  const free = Math.floor((disk.bavail / disk.blocks) * 100);
  if (free < 10) problems[key] = `${what} has less than 10% free`;
}

const file = path.join(root, 'tmp', `watch-${id}.json`);
let memory = {};
try {
  memory = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  // the first look
}
const next = decide(memory, { problems, restarts }, Date.now());
// Remembered only once it is out: a message that could not be sent is tried again at the next look.
if (next.tell.length && !(await send(`${id}\n${next.tell.join('\n')}`))) process.exit(1);
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(`${file}.tmp`, JSON.stringify(next.memory));
renameSync(`${file}.tmp`, file);
if (Object.keys(problems).length === 0) console.log(`${id}: in order`);
else if (!next.tell.length) console.log(`${id}: ${Object.values(problems).join('; ')}`);
