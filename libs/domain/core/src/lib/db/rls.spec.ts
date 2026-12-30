/**
 * Tenant isolation test (AC-PLAT-002, ADR-003).
 * Runs only when DATABASE_URL and DATABASE_OWNER_URL point at a migrated
 * database (locally: infra/docker-compose.yml + scripts/db/migrate.mjs; in CI:
 * the postgres service). Otherwise the suite is skipped, never silently green.
 */
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type DbHandle, withTenant, withoutTenant } from './client';
import { branch, organisation } from './schema';

const appUrl = process.env['DATABASE_URL'];
const ownerUrl = process.env['DATABASE_OWNER_URL'];
const hasDb = Boolean(appUrl && ownerUrl);

describe.skipIf(!hasDb)('row-level security', () => {
  let app: DbHandle;
  let owner: DbHandle;
  const orgA = randomUUID();
  const orgB = randomUUID();

  beforeAll(async () => {
    app = createDb(appUrl as string, { max: 2 });
    owner = createDb(ownerUrl as string, { max: 2 });
    for (const [id, name] of [
      [orgA, 'Org A'],
      [orgB, 'Org B'],
    ] as const) {
      await withTenant(app.db, { orgId: id }, async (tx) => {
        await tx.insert(organisation).values({ id, legalName: name, tradeName: name });
        await tx.insert(branch).values({ orgId: id, code: 'MAIN', name: `${name} main`, invoicePrefix: 'MN' });
      });
    }
  });

  afterAll(async () => {
    // The owner role bypasses nothing either (FORCE RLS applies to owners too),
    // so clean up inside tenant transactions.
    for (const id of [orgA, orgB]) {
      await withTenant(owner.db, { orgId: id }, async (tx) => {
        await tx.delete(branch).where(eq(branch.orgId, id));
        await tx.delete(organisation).where(eq(organisation.id, id));
      });
    }
    await app.close();
    await owner.close();
  });

  it('returns only the current organisation rows', async () => {
    const rows = await withTenant(app.db, { orgId: orgA }, (tx) => tx.select().from(branch));
    expect(rows.map((r) => r.orgId)).toEqual([orgA]);
  });

  it('returns nothing without a tenant context', async () => {
    const rows = await withoutTenant(app.db, (tx) => tx.select().from(branch));
    expect(rows).toHaveLength(0);
  });

  it('refuses a write for another organisation', async () => {
    // Drizzle wraps the PostgreSQL error ("Failed query: ...") and keeps the
    // database message in `cause`; the policy violation must be the reason.
    const error = await withTenant(app.db, { orgId: orgA }, (tx) =>
      tx.insert(branch).values({ orgId: orgB, code: 'X', name: 'Cross-tenant', invoicePrefix: 'X' }),
    ).then(
      () => undefined,
      (e: unknown) => e as Error & { cause?: { message?: string } },
    );
    expect(error).toBeDefined();
    expect(`${error?.cause?.message ?? ''} ${error?.message ?? ''}`).toMatch(/row-level security/);
  });

  it('cannot read another organisation by primary key', async () => {
    const rows = await withTenant(app.db, { orgId: orgA }, (tx) =>
      tx.select().from(organisation).where(eq(organisation.id, orgB)),
    );
    expect(rows).toHaveLength(0);
  });

  it('rejects a malformed organisation id before querying', async () => {
    await expect(withTenant(app.db, { orgId: 'not-a-uuid' }, async () => undefined)).rejects.toThrow(/UUID/);
  });
});
