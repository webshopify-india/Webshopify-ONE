import { Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { branch, membership, organisation, user, withTenant, withoutTenant, type DbHandle, type TenantContext } from '@webshopify-one/core';
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { type BootstrapOrganisationInput, invoicePrefixFrom } from './bootstrap-input';

@Injectable()
export class OrganisationsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionsService,
    private readonly access: BranchAccessService,
  ) {}

  /**
   * Create an organisation with its main branch; the signed-in person becomes
   * the owner and the organisation starts as a demo (ADR-012). The organisation
   * id is generated here because row-level security needs the tenant context
   * set before the first insert. If the person has already used their demo,
   * the whole transaction rolls back.
   */
  async bootstrap(input: BootstrapOrganisationInput, ownerUserId: string) {
    this.subscriptions.assertSignupOpen();
    const owner = await withoutTenant(this.handle.db, async (tx) => {
      const [person] = await tx.select().from(user).where(eq(user.id, ownerUserId));
      if (!person) throw new UnauthorizedException('Sign in required');
      if (input.ownerName && person.name !== input.ownerName) {
        const [updated] = await tx.update(user).set({ name: input.ownerName, updatedAt: new Date() }).where(eq(user.id, person.id)).returning();
        return updated;
      }
      return person;
    });

    const orgId = randomUUID();
    const ctx: TenantContext = { orgId, userId: owner.id };
    return withTenant(this.handle.db, ctx, async (tx) => {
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
      const demo = await this.subscriptions.startDemo(tx, ctx, owner.id);
      await this.audit.record(tx, ctx, {
        entity: 'organisation',
        entityId: orgId,
        action: 'create',
        after: { legalName: org.legalName, tradeName: org.tradeName, gstScheme: org.gstScheme, plan: demo.planCode },
      });

      return {
        organisation: org,
        branch: main,
        owner: { id: owner.id, name: owner.name, phone: owner.phone },
        subscription: { kind: 'demo' as const, planCode: demo.planCode, periodEnd: demo.periodEnd, daysLeft: demo.daysLeft },
      };
    });
  }

  /** The current organisation and the branches the caller works at, the one made at sign-up first. */
  async current(ctx: TenantContext) {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [org] = await tx.select().from(organisation).where(eq(organisation.id, ctx.orgId));
      if (!org) throw new NotFoundException('Organisation not found');
      const here = this.access.condition(branch.id, await this.access.within(tx, ctx));
      // The id is a time-ordered UUID: the first branch stays first however many are added.
      const branches = await tx.select().from(branch).where(and(eq(branch.orgId, ctx.orgId), here)).orderBy(asc(branch.id));
      return { organisation: org, branches };
    });
  }
}
