/**
 * Database client and the tenant boundary.
 *
 * Every tenant query runs inside `withTenant`, which opens a transaction and
 * sets `app.org_id` (and optionally `app.user_id`, `app.terminal_id`) with
 * `set_config(..., true)` so the values live only for that transaction. The
 * application role has no BYPASSRLS, so PostgreSQL's row-level security
 * policies (infra/db/migrations/0001_core.sql) enforce isolation even if a
 * query forgets a `where org_id = ...` clause (ADR-003, ADR-007).
 */
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
/** The transaction handle `withTenant` hands to its callback. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: Pool;
  close(): Promise<void>;
}

export function createDb(connectionString: string, options: { max?: number } = {}): DbHandle {
  const pool = new Pool({ connectionString, max: options.max ?? 10 });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

export interface TenantContext {
  orgId: string;
  userId?: string;
  terminalId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(value: string, name: string): string {
  if (!UUID.test(value)) {
    throw new Error(`${name} must be a UUID`);
  }
  return value;
}

/**
 * Run `fn` inside a transaction scoped to one organisation.
 * Throws before touching the database if the context is malformed.
 */
export async function withTenant<T>(db: Db, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  assertUuid(ctx.orgId, 'orgId');
  if (ctx.userId) assertUuid(ctx.userId, 'userId');
  if (ctx.terminalId) assertUuid(ctx.terminalId, 'terminalId');

  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${ctx.orgId}, true)`);
    await tx.execute(sql`select set_config('app.user_id', ${ctx.userId ?? ''}, true)`);
    await tx.execute(sql`select set_config('app.terminal_id', ${ctx.terminalId ?? ''}, true)`);
    return fn(tx);
  });
}

/**
 * Platform-level work with no organisation selected (sign-in lookups, plan
 * catalogue, a person's own memberships across organisations). Tenant tables
 * return no rows because `app.org_id` is unset, except where a policy grants
 * the signed-in user access to their own rows through `app.user_id`
 * (migration 0003: core.membership).
 */
export async function withoutTenant<T>(db: Db, fn: (tx: Tx) => Promise<T>, actor: { userId?: string } = {}): Promise<T> {
  if (actor.userId) assertUuid(actor.userId, 'userId');
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', '', true)`);
    await tx.execute(sql`select set_config('app.user_id', ${actor.userId ?? ''}, true)`);
    await tx.execute(sql`select set_config('app.terminal_id', '', true)`);
    return fn(tx);
  });
}
