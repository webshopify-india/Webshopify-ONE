#!/usr/bin/env node
/**
 * Create the settings file of a Webshopify One tile with fresh random secrets.
 *
 * It never overwrites: the secrets of a tile that has data must not change by
 * accident (a new database password would lock the tile out of its own data).
 * The file is readable by its owner only and Git ignores it (.env, .env.*).
 *
 * Usage:
 *   node scripts/deploy/init-env.mjs                      production: infra/casaos/.env
 *   node scripts/deploy/init-env.mjs --staging            staging beside it: infra/casaos/.env.staging
 *   node scripts/deploy/init-env.mjs --file <path> --id <app id> --port <n> --alias <name> [--edge <network>] [--subnet <a.b.c.d/28>] [--backups <folder>]
 */
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};

const staging = flag('staging');
const file = path.resolve(root, value('file', staging ? 'infra/casaos/.env.staging' : 'infra/casaos/.env'));
const id = value('id', staging ? 'webshopify-one-staging' : 'webshopify-one');
const port = value('port', staging ? '4091' : '4090');
const alias = value('alias', `${id}-gateway`);
const edge = value('edge', 'webshopify-net');
const host = value('host', 'one.webshopify.in');
const backups = value('backups', `/DATA/AppData/${id}/backups`);
// Each tile has its own range: Docker's own pools are used up on a server with many applications.
const subnet = value('subnet', staging ? '10.252.41.16/28' : '10.252.41.0/28');

if (!/^[a-z0-9][a-z0-9-]{2,40}$/.test(id)) throw new Error(`--id "${id}" must be lower-case letters, digits and hyphens`);
if (!/^[0-9]{2,5}$/.test(port)) throw new Error(`--port "${port}" must be a number`);
if (!/^[0-9]{1,3}(\.[0-9]{1,3}){3}\/[0-9]{1,2}$/.test(subnet)) throw new Error(`--subnet "${subnet}" must look like 10.252.41.0/28`);

if (existsSync(file)) {
  console.error(`${path.relative(root, file)} already exists and was left untouched.`);
  console.error('Its secrets belong to a tile that may hold data. Delete it yourself only if that tile and its volume are gone.');
  process.exit(1);
}

const secret = () => randomBytes(32).toString('hex');
const lines = [
  `# Webshopify One tile "${id}". Created ${new Date().toLocaleDateString('en-CA')} by scripts/deploy/init-env.mjs.`,
  '# Secrets: never commit, never paste into a chat or a ticket. Keep a copy in the password manager;',
  '# without WSO_BACKUP_PASSPHRASE a backup cannot be restored.',
  `WSO_APP_ID=${id}`,
  `WSO_GATEWAY_PORT=${port}`,
  `WSO_PUBLIC_HOST=${host}`,
  'WSO_VERSION=dev',
  `WSO_EDGE_NETWORK=${edge}`,
  `WSO_EDGE_ALIAS=${alias}`,
  `WSO_INTERNAL_SUBNET=${subnet}`,
  `WSO_OWNER_DB_PASSWORD=${secret()}`,
  `WSO_APP_DB_PASSWORD=${secret()}`,
  `WSO_AUTH_SECRET=${secret()}`,
  `WSO_BACKUP_PASSPHRASE=${secret()}`,
  `WSO_BACKUP_DIR=${backups}`,
  'WSO_OTP_PROVIDER=operator',
  'WSO_SIGNUP_MODE=open',
  '# Search engines are told not to list anything until this line is uncommented at launch:',
  '# WSO_ROBOTS_HEADER=',
  'WSO_LOG_LEVEL=info',
  '',
];
writeFileSync(file, lines.join('\n'), { mode: 0o600, flag: 'wx' });
console.log(`Created ${path.relative(root, file)} (readable by you only) for tile "${id}" on port ${port}.`);
console.log(`Next: node scripts/deploy/release.mjs${staging ? ' --staging' : ''}`);
