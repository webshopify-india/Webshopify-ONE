/**
 * Permission matrix (AC-ADMIN-003) against the seeded core.role_permission map.
 * Runs when DATABASE_URL points at a migrated database; skipped otherwise.
 */
import { branch, createDb, membership, organisation, user, withTenant, withoutTenant, type DbHandle } from '@webshopify-one/core';
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PermissionsService } from './permissions.service';

const appUrl = process.env['DATABASE_URL'];

describe.skipIf(!appUrl)('PermissionsService matrix', () => {
  let handle: DbHandle;
  let permissions: PermissionsService;
  const orgId = randomUUID();
  const people: Record<string, string> = {};
  const roles = ['owner', 'manager', 'cashier', 'accountant', 'staff'] as const;

  beforeAll(async () => {
    handle = createDb(appUrl as string, { max: 2 });
    permissions = new PermissionsService(handle);
    const stamp = String(Date.now()).slice(-7);
    await withoutTenant(handle.db, async (tx) => {
      for (const [i, role] of roles.entries()) {
        const [p] = await tx.insert(user).values({ phone: `7${stamp}${i}${i}`, name: role }).returning();
        people[role] = p.id;
      }
    });
    await withTenant(handle.db, { orgId }, async (tx) => {
      await tx.insert(organisation).values({ id: orgId, legalName: 'Matrix', tradeName: 'Matrix' });
      await tx.insert(branch).values({ orgId, code: 'MAIN', name: 'Main', invoicePrefix: 'MX' });
      for (const role of roles) await tx.insert(membership).values({ orgId, userId: people[role], role });
    });
  });

  afterAll(async () => {
    await withTenant(handle.db, { orgId }, (tx) => tx.delete(membership).where(eq(membership.orgId, orgId)));
    await withoutTenant(handle.db, (tx) => tx.delete(user).where(inArray(user.id, Object.values(people))));
    await handle.close();
    // The application cannot delete a branch (ADR-019): the shop made for this suite is removed by the owner role, where there is one.
    const ownerUrl = process.env['DATABASE_OWNER_URL'];
    if (!ownerUrl) return;
    const owner = createDb(ownerUrl, { max: 1 });
    try {
      await withTenant(owner.db, { orgId }, async (tx) => {
        await tx.delete(branch).where(eq(branch.orgId, orgId));
        await tx.delete(organisation).where(eq(organisation.id, orgId));
      });
    } finally {
      await owner.close();
    }
  });

  const cases: Array<[string, string, boolean]> = [
    ['owner', 'anything.at.all', true],
    ['manager', 'sales.bill.void', true],
    ['manager', 'core.terminal.manage', true],
    ['manager', 'ledger.export', false],
    ['cashier', 'sales.bill.create', true],
    ['manager', 'catalogue.cost.view', true],
    ['accountant', 'catalogue.cost.view', true],
    ['cashier', 'catalogue.cost.view', false],
    ['staff', 'catalogue.cost.view', false],
    ['cashier', 'sales.bill.void', false],
    ['cashier', 'core.terminal.manage', false],
    ['accountant', 'ledger.report.view', true],
    ['accountant', 'sales.bill.create', false],
    ['staff', 'core.self.view', true],
    ['staff', 'ledger.report.view', false],
  ];

  it.each(cases)('%s → %s = %s', async (role, permission, expected) => {
    await expect(permissions.has({ orgId, userId: people[role] }, permission)).resolves.toBe(expected);
  });

  it('denies a person with no membership and a device without a user', async () => {
    await expect(permissions.has({ orgId: randomUUID(), userId: people['owner'] }, 'sales.bill.create')).resolves.toBe(false);
    await expect(permissions.has({ orgId, terminalId: randomUUID() }, 'sales.bill.create')).resolves.toBe(false);
  });
});
