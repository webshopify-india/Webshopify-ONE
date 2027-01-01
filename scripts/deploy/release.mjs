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
 * settings file against the security baseline (scripts/security/baseline.mjs --tile).
 *
 * If the new version does not become healthy or fails the checks of smoke.mjs, the tile goes back to the version it
 * had, by itself (ADR-046). Not when the new version has changed the database: whether the earlier one can live with
 * that is for a person to say. The exit code is 1 either way. --stay leaves the tile as it is. Nothing is deleted: the images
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

const services = ['gateway', 'web', 'api', 'engine', 'backup'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const gatewayHealthy = () =>
  spawnSync('docker', [...compose, 'ps', '--format', 'json', 'gateway'], { cwd: root, encoding: 'utf8' })
    .stdout.trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .flat()
    .some((container) => container.Health === 'healthy');
/** The gateway is healthy only when the web server and the API behind it are. */
async function becomesHealthy() {
  for (const deadline = Date.now() + 180_000; Date.now() < deadline; await sleep(2000)) if (gatewayHealthy()) return true;
  return false;
}
/** The names of the migrations the database has; null when it cannot be asked. */
function migrations() {
  const asked = spawnSync('docker', [...compose, 'exec', '-T', 'postgres', 'psql', '-U', 'wso_owner', '-d', 'webshopify_one', '-Atc', 'SELECT name FROM public.schema_migrations ORDER BY name'], { cwd: root, encoding: 'utf8' });
  return asked.status === 0 ? asked.stdout.trim() : null;
}
const robots = Object.hasOwn(settings, 'WSO_ROBOTS_HEADER') && settings.WSO_ROBOTS_HEADER === '' ? 'index' : 'noindex';
const smokeFails = (v) => spawnSync(process.execPath, [path.join(root, 'scripts/deploy/smoke.mjs'), '--env-file', envFile, '--base', `http://127.0.0.1:${settings.WSO_GATEWAY_PORT || 4090}`, '--version', v, '--robots', robots], { cwd: root, stdio: 'inherit' }).status !== 0;
function setVersion(v) {
  const text = readFileSync(envFile, 'utf8');
  writeFileSync(envFile, /^WSO_VERSION=.*$/m.test(text) ? text.replace(/^WSO_VERSION=.*$/m, `WSO_VERSION=${v}`) : `${text.trimEnd()}\nWSO_VERSION=${v}\n`, { mode: 0o600 });
}

const before = { version: settings.WSO_VERSION, healthy: gatewayHealthy(), migrations: migrations() };

/** The new version is no good: back to the one before, where that is safe. Always ends the release as failed. */
async function goBack(reason) {
  console.error(`\n${reason}`);
  const after = migrations();
  const why = flag('stay')
    ? '--stay was given'
    : !before.version || before.version === version
      ? 'there is no other version to go back to'
      : !before.healthy
        ? `version ${before.version} was not healthy before this release either`
        : before.migrations === null || after === null
          ? 'the database could not be asked whether this release changed it'
          : before.migrations !== after
            ? 'this release has changed the database; read "Going back" in Docs/Operations/Runbooks/Deployment.md first'
            : services.some((s) => spawnSync('docker', ['image', 'inspect', `webshopify-one-${s}:${before.version}`], { stdio: 'ignore' }).status !== 0)
              ? `the images of version ${before.version} are not on this server any more`
              : null;
  if (why) {
    console.error(`The tile was NOT taken back: ${why}. By hand: node scripts/deploy/release.mjs --no-build --version <earlier version>`);
    process.exit(1);
  }
  console.error(`Going back to version ${before.version}\n`);
  setVersion(before.version);
  const well = docker([...compose, 'up', '-d', '--remove-orphans']).status === 0 && (await becomesHealthy()) && !smokeFails(before.version);
  console.error(well ? `\nThe release of ${version} failed. The tile is running version ${before.version} again.` : `\nThe release of ${version} failed, and version ${before.version} did not come back in order. The tile needs a person NOW.`);
  process.exit(1);
}

/** Docker looks at the database every ten seconds: for a moment after a pause or a start it still counts as unhealthy, and nothing would start beside it. */
async function databaseReady() {
  const ask = () => spawnSync('docker', ['inspect', '-f', '{{.State.Health.Status}}', `${settings.WSO_APP_ID || 'webshopify-one'}-postgres-1`], { encoding: 'utf8' });
  for (const end = Date.now() + 90_000; ; await new Promise((r) => setTimeout(r, 2000))) {
    const seen = ask();
    // Not there yet: this release brings it.
    if (seen.status !== 0 || seen.stdout.trim() === 'healthy') return true;
    if (Date.now() > end) return false;
  }
}

// Built first: a build that fails leaves the tile and its settings file as they were.
if (!flag('no-build') && docker([...compose, 'build'], { env: { ...process.env, WSO_VERSION: version } }).status !== 0) process.exit(1);
if (!(await databaseReady())) {
  console.error('The database of this tile is not healthy. Nothing was changed: look at it first.');
  process.exit(1);
}
setVersion(version);
console.log(`Tile "${settings.WSO_APP_ID}" -> version ${version}\n`);
if (docker([...compose, 'up', '-d', '--remove-orphans']).status !== 0) {
  await goBack('The tile did not start. If the migration step failed, read it: docker compose --env-file <file> -f infra/casaos/docker-compose.yml logs migrate');
}
if (!(await becomesHealthy())) {
  docker([...compose, 'ps', '-a']);
  await goBack('The gateway did not become healthy within three minutes.');
}
if (smokeFails(version)) await goBack('The tile is running but fails its checks.');
// The containers themselves and the settings file (Docs/Operations/Security-Baseline.md). Reads only.
console.log('');
const baseline = spawnSync(process.execPath, [path.join(root, 'scripts/security/baseline.mjs'), '--tile', '--env-file', envFile], { cwd: root, stdio: 'inherit' });
if (baseline.status !== 0) {
  console.error(`\nThe tile is running but ${baseline.status} item(s) of the security baseline failed. To go back: node scripts/deploy/release.mjs --no-build --version <earlier version>`);
  process.exit(1);
}
console.log(`\nTile "${settings.WSO_APP_ID}" is running version ${version} on http://127.0.0.1:${settings.WSO_GATEWAY_PORT || 4090}`);
console.log(`The Cloudflare Tunnel on network "${edge}" reaches it as http://${settings.WSO_EDGE_ALIAS || 'webshopify-one-gateway'}:80`);
