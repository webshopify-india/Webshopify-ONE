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
import { branch, deviceSession, organisation, terminal, terminalRegistration } from './schema';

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
        await tx.delete(deviceSession).where(eq(deviceSession.orgId, id));
        await tx.delete(terminalRegistration).where(eq(terminalRegistration.orgId, id));
        await tx.delete(terminal).where(eq(terminal.orgId, id));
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

  it('keeps device credentials inside their shop once a shop is selected, and findable by their secret before one is (migration 0009)', async () => {
    const soon = new Date(Date.now() + 60_000);
    const made: Record<string, { terminalId: string; code: string; token: string }> = {};
    for (const id of [orgA, orgB]) {
      made[id] = await withTenant(app.db, { orgId: id }, async (tx) => {
        const [b] = await tx.select({ id: branch.id }).from(branch);
        const [t] = await tx.insert(terminal).values({ orgId: id, branchId: b.id, code: 'T1', name: 'Counter 1' }).returning({ id: terminal.id });
        const code = `code-${randomUUID()}`;
        const token = `token-${randomUUID()}`;
        await tx.insert(terminalRegistration).values({ orgId: id, terminalId: t.id, codeHash: code, expiresAt: soon });
        await tx.insert(deviceSession).values({ orgId: id, terminalId: t.id, tokenHash: token, expiresAt: soon });
        return { terminalId: t.id, code, token };
      });
    }

    // Inside shop A only A's rows exist, also when B's are asked for by their secret.
    const inA = await withTenant(app.db, { orgId: orgA }, async (tx) => ({
      sessions: await tx.select().from(deviceSession),
      codes: await tx.select().from(terminalRegistration),
      othersSession: await tx.select().from(deviceSession).where(eq(deviceSession.tokenHash, made[orgB].token)),
      othersCode: await tx.select().from(terminalRegistration).where(eq(terminalRegistration.codeHash, made[orgB].code)),
      // Revoking by terminal reaches nothing of shop B.
      revoked: await tx.update(deviceSession).set({ revokedAt: new Date() }).where(eq(deviceSession.terminalId, made[orgB].terminalId)).returning({ id: deviceSession.id }),
    }));
    expect(inA.sessions.map((r) => r.orgId)).toEqual([orgA]);
    expect(inA.codes.map((r) => r.orgId)).toEqual([orgA]);
    expect(inA.othersSession).toHaveLength(0);
    expect(inA.othersCode).toHaveLength(0);
    expect(inA.revoked).toHaveLength(0);

    // Shop A cannot write a device session that belongs to shop B.
    const forged = await withTenant(app.db, { orgId: orgA }, (tx) =>
      tx.insert(deviceSession).values({ orgId: orgB, terminalId: made[orgB].terminalId, tokenHash: `token-${randomUUID()}`, expiresAt: soon }),
    ).then(
      () => undefined,
      (e: unknown) => e as Error & { cause?: { message?: string } },
    );
    expect(`${forged?.cause?.message ?? ''} ${forged?.message ?? ''}`).toMatch(/row-level security/);

    // Before any shop is selected, a counter is found by its secret and its last use can be noted: that is how it signs in.
    const before = await withoutTenant(app.db, async (tx) => ({
      session: await tx.select().from(deviceSession).where(eq(deviceSession.tokenHash, made[orgB].token)),
      code: await tx.select().from(terminalRegistration).where(eq(terminalRegistration.codeHash, made[orgB].code)),
      touched: await tx.update(deviceSession).set({ lastSeenAt: new Date() }).where(eq(deviceSession.tokenHash, made[orgB].token)).returning({ id: deviceSession.id }),
    }));
    expect(before.session.map((r) => r.orgId)).toEqual([orgB]);
    expect(before.session[0].revokedAt).toBeNull();
    expect(before.code).toHaveLength(1);
    expect(before.touched).toHaveLength(1);
  });

  it('rejects a malformed organisation id before querying', async () => {
    await expect(withTenant(app.db, { orgId: 'not-a-uuid' }, async () => undefined)).rejects.toThrow(/UUID/);
  });
});
