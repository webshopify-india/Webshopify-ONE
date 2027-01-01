#!/usr/bin/env node
/**
 * Breaks a throwaway tile on purpose and looks whether it mends itself (ADR-046). Refuses the production tile.
 *
 *   node scripts/deploy/heal-check.mjs --env-file <the settings file of a throwaway tile>
 *
 * 1. The API's and the web server's programs are frozen: both must be ended and started again, and answer.
 * 2. The database is frozen for longer than that: the API must say so and must not be started again.
 * 3. A release that fails its checks must go back by itself; one that has changed the database must not.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const at = process.argv.indexOf('--env-file');
const envFile = at >= 0 ? path.resolve(root, process.argv[at + 1]) : null;
const setting = (name) => readFileSync(envFile, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1].trim();
const id = envFile && setting('WSO_APP_ID');
if (!id || id === 'webshopify-one') {
  console.error('Refused: name the settings file of a throwaway tile with --env-file. This check breaks things.');
  process.exit(2);
}
const run = (cmd, argv, options = {}) => spawnSync(cmd, argv, { cwd: root, encoding: 'utf8', ...options });
const inspect = (service, format) => run('docker', ['inspect', '-f', format, `${id}-${service}-1`]).stdout.trim();
const restarts = (service) => Number(inspect(service, '{{.RestartCount}}'));
const health = (service) => inspect(service, '{{.State.Health.Status}}');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, seconds) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(1000)) if (what()) return true;
  return false;
}
let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};
const release = (version) => run(process.execPath, ['scripts/deploy/release.mjs', '--env-file', envFile, '--no-build', '--version', version]);

// 1.
const frozen = ['api', 'web'];
const was = Object.fromEntries(frozen.map((s) => [s, restarts(s)]));
const began = Date.now();
for (const s of frozen) {
  // The child of the container's init is the program itself.
  const r = run('docker', ['exec', `${id}-${s}-1`, 'node', '-e', "const fs=require('fs');for(const p of fs.readdirSync('/proc'))if(/^[0-9]+$/.test(p)&&fs.readFileSync('/proc/'+p+'/stat','utf8').split(') ')[1].split(' ')[1]==='1')process.kill(+p,'SIGSTOP')"]);
  if (r.status !== 0) check(`${s} can be frozen`, false, r.stderr);
}
for (const s of frozen) {
  const back = await until(() => restarts(s) === was[s] + 1 && health(s) === 'healthy', 150);
  check(`${s}: a program that hangs is ended and started again, once (${Math.round((Date.now() - began) / 1000)} s)`, back, `restarts ${was[s]} -> ${restarts(s)}, ${health(s)}`);
  check(`${s}: its log says so`, /"event":"self-heal"/.test(run('docker', ['logs', '--since', '5m', `${id}-${s}-1`]).stdout));
}

// 2.
const count = restarts('api');
run('docker', ['pause', `${id}-postgres-1`]);
try {
  check('api: says that the database is away', await until(() => health('api') === 'unhealthy', 90), health('api'));
  await sleep(45_000);
  check('api: is not started again for it', restarts('api') === count, `restarts ${count} -> ${restarts('api')}`);
} finally {
  run('docker', ['unpause', `${id}-postgres-1`]);
}
check('api: is healthy again once the database is back', (await until(() => health('api') === 'healthy' && health('gateway') === 'healthy', 60)) && restarts('api') === count, health('api'));

// Docker still has to notice it as well: a release waits for that by itself (scripts/deploy/release.mjs).
// 3. The same images under another name report the wrong version, which fails the checks after a release.
const good = setting('WSO_VERSION');
const names = ['gateway', 'web', 'api', 'engine', 'backup'];
const tag = (version) => names.forEach((n) => run('docker', ['tag', `webshopify-one-${n}:${good}`, `webshopify-one-${n}:${version}`]));
const bad = [`${good}-bad`, `${good}-bad-database`];
try {
  tag(bad[0]);
  let r = release(bad[0]);
  check('a release that fails its checks is taken back by itself, and still counts as failed', r.status === 1 && setting('WSO_VERSION') === good && r.stderr.includes(`running version ${good} again`) && inspect('api', '{{.Config.Image}}').endsWith(`:${good}`), r.stderr.slice(-600));
  tag(bad[1]);
  const built = run('docker', ['build', '-q', '-t', `webshopify-one-api:${bad[1]}`, '-'], { input: `FROM webshopify-one-api:${good}\nUSER root\nRUN echo 'SELECT 1;' > /app/infra/db/migrations/9999_heal_check.sql\nUSER node\n` });
  r = release(bad[1]);
  check('one that has changed the database is not', built.status === 0 && r.status === 1 && setting('WSO_VERSION') === bad[1] && r.stderr.includes('has changed the database'), built.stderr.slice(-300) + r.stderr.slice(-600));
  r = release(good);
  check('and a person can take it back', r.status === 0 && setting('WSO_VERSION') === good, r.stderr.slice(-600));
} finally {
  // Only the names made here; the images themselves are those of the good version.
  if (setting('WSO_VERSION') === good) for (const v of bad) run('docker', ['image', 'rm', ...names.map((n) => `webshopify-one-${n}:${v}`)]);
}
console.log(`\n${failures} failed`);
process.exit(Math.min(failures, 100));
