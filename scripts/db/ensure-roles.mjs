#!/usr/bin/env node
/**
 * Make sure the application role exists with the password in WSO_APP_DB_PASSWORD.
 * Runs as the owner role (DATABASE_OWNER_URL) before the migrations of a deployed
 * tile (infra/casaos/docker-compose.yml). Safe to run again: it creates the role
 * the first time and afterwards only sets its password and attributes, so changing
 * the password in the tile's settings and starting the tile again rotates it.
 *
 * The application role can sign in and nothing more: it cannot bypass row-level
 * security, create roles or create databases (Docs/Architecture/Multi-Tenant-Architecture.md).
 * Local development and CI create the same role with infra/db/init/001-roles.sql.
 *
 * Usage: node scripts/db/ensure-roles.mjs
 */
import pg from 'pg';

const APP_ROLE = 'wso_app';
const ownerUrl = process.env.DATABASE_OWNER_URL;
const password = process.env.WSO_APP_DB_PASSWORD;
if (!ownerUrl) {
  console.error('DATABASE_OWNER_URL is not set');
  process.exit(2);
}
if (!password || password.length < 24) {
  console.error('WSO_APP_DB_PASSWORD is not set or is shorter than 24 characters (scripts/deploy/init-env.mjs generates one)');
  process.exit(2);
}

const client = new pg.Client({ connectionString: ownerUrl });
await client.connect();
try {
  const database = (await client.query('select current_database() as name')).rows[0].name;
  const exists = (await client.query('select 1 from pg_roles where rolname = $1', [APP_ROLE])).rowCount > 0;
  const role = pg.escapeIdentifier(APP_ROLE);
  const attributes = `LOGIN PASSWORD ${pg.escapeLiteral(password)} NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION`;
  // Role statements take no parameters, so the two values are quoted by the driver's own escaping.
  await client.query(`${exists ? 'ALTER' : 'CREATE'} ROLE ${role} ${attributes}`);
  await client.query(`GRANT CONNECT ON DATABASE ${pg.escapeIdentifier(database)} TO ${role}`);
  console.log(`${exists ? 'updated' : 'created'}  role ${APP_ROLE} (sign-in only, no bypass of row-level security)`);
} finally {
  await client.end();
}
