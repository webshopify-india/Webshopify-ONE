import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  auditLog,
  branch,
  membership,
  organisation,
  user,
  withTenant,
  type DbHandle,
  type TenantContext,
} from '@webshopify-one/core';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DB } from '../db/db.module';
import { type BootstrapOrganisationInput, invoicePrefixFrom } from './bootstrap-input';

@Injectable()
export class OrganisationsService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  /**
   * Create an organisation with its main branch and owner membership.
   * The organisation id is generated here because row-level security needs
   * the tenant context set before the first insert.
   */
  async bootstrap(input: BootstrapOrganisationInput) {
    const orgId = randomUUID();
    return withTenant(this.handle.db, { orgId }, async (tx) => {
      const [owner] = await tx
        .insert(user)
        .values({ phone: input.ownerPhone, name: input.ownerName, preferredLanguage: input.defaultLanguage })
        .onConflictDoUpdate({ target: user.phone, set: { name: input.ownerName } })
        .returning();

      const [org] = await tx
        .insert(organisation)
        .values({
          id: orgId,
          legalName: input.legalName,
          tradeName: input.tradeName,
          tradeNameTa: input.tradeNameTa,
          gstin: input.gstin,
          gstScheme: input.gstScheme,
          stateCode: input.stateCode,
          defaultLanguage: input.defaultLanguage,
        })
        .returning();

      const [main] = await tx
        .insert(branch)
        .values({
          orgId,
          code: 'MAIN',
          name: input.tradeName,
          nameTa: input.tradeNameTa,
          stateCode: input.stateCode,
          placeOfSupply: input.stateCode,
          invoicePrefix: invoicePrefixFrom(input.tradeName),
        })
        .returning();

      await tx.insert(membership).values({ orgId, userId: owner.id, role: 'owner' });
      await tx.insert(auditLog).values({
        orgId,
        actorUserId: owner.id,
        entity: 'organisation',
        entityId: orgId,
        action: 'create',
        after: { legalName: org.legalName, tradeName: org.tradeName, gstScheme: org.gstScheme },
      });

      return {
        organisation: org,
        branch: main,
        owner: { id: owner.id, name: owner.name, phone: owner.phone },
      };
    });
  }

  /** The current organisation and its branches, within the caller's tenant context. */
  async current(ctx: TenantContext) {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [org] = await tx.select().from(organisation).where(eq(organisation.id, ctx.orgId));
      if (!org) throw new NotFoundException('Organisation not found');
      const branches = await tx.select().from(branch).where(eq(branch.orgId, ctx.orgId));
      return { organisation: org, branches };
    });
  }
}
