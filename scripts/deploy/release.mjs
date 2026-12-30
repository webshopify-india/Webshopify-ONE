#!/usr/bin/env node
/**
 * Build and start (or update) a Webshopify One tile on this server, then check it.
 *
 *   node scripts/deploy/release.mjs                 production: infra/casaos/.env
 *   node scripts/deploy/release.mjs --staging       infra/casaos/.env.staging
 *   node scripts/deploy/release.mjs --env-file <f>  any other tile
 *   --version <v>   image tag and reported version; default: today's date and the commit (2026.12.30-4f152b4)
 *   --no-build      start the images of that version as they are (going back to an earlier version)
 *
 * What it does: writes the version into the tile's settings file, builds the images,
 * starts the tile (the migration step runs first), waits until the gateway is healthy,
 * runs scripts/deploy/smoke.mjs through the gateway, and checks the containers and the
 * settings file against the security baseline (scripts/security/baseline.mjs --tile). Nothing is deleted: the images
 * of earlier versions stay on the server, and the database volume is never touched.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const envFile = path.resolve(root, value('env-file', flag('staging') ? 'infra/casaos/.env.staging' : 'infra/casaos/.env'));
if (!existsSync(envFile)) {
  console.error(`${path.relative(root, envFile)} does not exist. Create it first: node scripts/deploy/init-env.mjs${flag('staging') ? ' --staging' : ''}`);
  process.exit(2);
}
const read = () =>
  Object.fromEntries(
    readFileSync(envFile, 'utf8')
      .split('\n')
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  );
const settings = read();
const git = (...argv) => execFileSync('git', argv, { cwd: root, encoding: 'utf8' }).trim();

function defaultVersion() {
  const now = new Date();
  const date = `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`;
  // A tile built from files that are not committed says so in its version.
  return `${date}-${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? '-dirty' : ''}`;
}
const version = value('version', defaultVersion());
if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/.test(version)) {
  console.error(`"${version}" cannot be an image tag`);
  process.exit(2);
}

const docker = (argv, options = {}) => spawnSync('docker', argv, { cwd: root, stdio: 'inherit', ...options });
const compose = ['compose', '--env-file', envFile, '-f', path.join(root, 'infra/casaos/docker-compose.yml')];

// The network of the Cloudflare Tunnel must exist before the gateway can join it.
const edge = settings.WSO_EDGE_NETWORK || 'webshopify-net';
if (spawnSync('docker', ['network', 'inspect', edge], { stdio: 'ignore' }).status !== 0) {
  console.error(`Docker network "${edge}" does not exist.`);
  console.error('It belongs to the main website (www.webshopify.in): start that first. On a server without it, create one: docker network create --subnet <free /28> ' + edge);
  process.exit(2);
}

const text = readFileSync(envFile, 'utf8');
writeFileSync(envFile, /^WSO_VERSION=.*$/m.test(text) ? text.replace(/^WSO_VERSION=.*$/m, `WSO_VERSION=${version}`) : `${text.trimEnd()}\nWSO_VERSION=${version}\n`, { mode: 0o600 });
console.log(`Tile "${settings.WSO_APP_ID}" -> version ${version}\n`);

if (!flag('no-build') && docker([...compose, 'build']).status !== 0) process.exit(1);
if (docker([...compose, 'up', '-d', '--remove-orphans']).status !== 0) {
  console.error('\nThe tile did not start. If the migration step failed, read it: docker compose --env-file <file> -f infra/casaos/docker-compose.yml logs migrate');
  process.exit(1);
}

// Wait for the gateway: it is healthy only when the web server and the API behind it are.
const deadline = Date.now() + 180_000;
let healthy = false;
while (Date.now() < deadline && !healthy) {
  const out = spawnSync('docker', [...compose, 'ps', '--format', 'json', 'gateway'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  healthy = out
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .flat()
    .some((container) => container.Health === 'healthy');
  if (!healthy) await new Promise((resolve) => setTimeout(resolve, 2000));
}
if (!healthy) {
  console.error('\nThe gateway did not become healthy within three minutes.');
  docker([...compose, 'ps', '-a']);
  process.exit(1);
}

const robots = Object.hasOwn(settings, 'WSO_ROBOTS_HEADER') && settings.WSO_ROBOTS_HEADER === '' ? 'index' : 'noindex';
const smoke = spawnSync(process.execPath, [path.join(root, 'scripts/deploy/smoke.mjs'), '--base', `http://127.0.0.1:${settings.WSO_GATEWAY_PORT || 4090}`, '--version', version, '--robots', robots], { cwd: root, stdio: 'inherit' });
if (smoke.status !== 0) {
  console.error(`\nThe tile is running but ${smoke.status} check(s) failed. To go back: node scripts/deploy/release.mjs --no-build --version <earlier version>`);
  process.exit(1);
}
// The containers themselves and the settings file (Docs/Operations/Security-Baseline.md). Reads only.
console.log('');
const baseline = spawnSync(process.execPath, [path.join(root, 'scripts/security/baseline.mjs'), '--tile', '--env-file', envFile], { cwd: root, stdio: 'inherit' });
if (baseline.status !== 0) {
  console.error(`\nThe tile is running but ${baseline.status} item(s) of the security baseline failed. To go back: node scripts/deploy/release.mjs --no-build --version <earlier version>`);
  process.exit(1);
}
console.log(`\nTile "${settings.WSO_APP_ID}" is running version ${version} on http://127.0.0.1:${settings.WSO_GATEWAY_PORT || 4090}`);
console.log(`The Cloudflare Tunnel on network "${edge}" reaches it as http://${settings.WSO_EDGE_ALIAS || 'webshopify-one-gateway'}:80`);
