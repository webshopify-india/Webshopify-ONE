import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { accountAccess, demoPeriod, paidPeriod, type AccountAccess, type BillingPeriod } from '@webshopify-one/contracts';
import {
  entitlement,
  paymentIntent,
  plan,
  planEntitlement,
  planPrice,
  subscription,
  user,
  withTenant,
  withoutTenant,
  type DbHandle,
  type TenantContext,
  type Tx,
} from '@webshopify-one/core';
import { and, asc, desc, eq, gt, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGE = 'core.subscription.manage';

export interface SubscriptionView {
  id: string;
  kind: 'demo' | 'paid';
  planCode: string;
  planName: string;
  planNameTa: string | null;
  period: BillingPeriod | null;
  status: string;
  periodStart: Date;
  periodEnd: Date;
  accessUntil: Date;
}

export interface AccountView {
  subscription: SubscriptionView | null;
  access: AccountAccess;
  history: SubscriptionView[];
}

export interface PlanOffer {
  code: string;
  name: string;
  nameTa: string | null;
  prices: Array<{ period: BillingPeriod; amount: number; currency: string }>;
  /** True when the plan can be bought now: published, a price in force and a payment provider configured. */
  purchasable: boolean;
}

/**
 * Accounts (ADR-012): the plan catalogue, the 5-day demo every organisation
 * starts with, the account state worked out from the subscription's dates,
 * and the paid plan activated by a confirmed payment.
 */
@Injectable()
export class SubscriptionsService {
  private readonly signupOpen: boolean;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.signupOpen = config.get('SIGNUP_MODE') !== 'closed';
  }

  // ---- public catalogue --------------------------------------------------------

  /** What the entry site shows: the demo, the published paid plans with the prices in force, and whether sign-up and payment are open. */
  async plans(): Promise<{ signupOpen: boolean; paymentsAvailable: boolean; demo: { code: string; name: string; nameTa: string | null; days: number } | null; plans: PlanOffer[] }> {
    return withoutTenant(this.handle.db, async (tx) => {
      const published = await tx.select().from(plan).where(eq(plan.status, 'published')).orderBy(asc(plan.sort), asc(plan.code));
      const prices = await tx
        .select()
        .from(planPrice)
        .where(and(lte(planPrice.effectiveFrom, sql`current_date`), or(isNull(planPrice.effectiveTo), gte(planPrice.effectiveTo, sql`current_date`))))
        .orderBy(desc(planPrice.effectiveFrom));
      const demo = published.find((p) => p.kind === 'demo' && p.demoDays);
      const plans = published
        .filter((p) => p.kind === 'paid')
        .map((p) => {
          const own = (['monthly', 'annual'] as const)
            .map((period) => prices.find((x) => x.planCode === p.code && x.period === period))
            .filter((x): x is typeof planPrice.$inferSelect => Boolean(x))
            .map((x) => ({ period: x.period, amount: Number(x.amount), currency: x.currency }));
          return { code: p.code, name: p.name, nameTa: p.nameTa, prices: own, purchasable: this.provider.available && own.length > 0 };
        });
      return {
        signupOpen: this.signupOpen,
        paymentsAvailable: this.provider.available,
        demo: demo ? { code: demo.code, name: demo.name, nameTa: demo.nameTa, days: demo.demoDays as number } : null,
        plans,
      };
    });
  }

  // ---- the demo every organisation starts with ---------------------------------

  /** Sign-up can be closed with SIGNUP_MODE=closed while existing organisations keep working (OD-025). */
  assertSignupOpen(): void {
    if (!this.signupOpen) throw new ForbiddenException({ message: 'New sign-ups are not open', code: 'SIGNUP_CLOSED' });
  }

  /**
   * Called inside the transaction that creates the organisation. Claims the
   * person's one demo atomically, writes the subscription and copies the
   * plan's limits to entitlement rows that end with it.
   */
  async startDemo(tx: Tx, ctx: TenantContext, userId: string): Promise<{ subscriptionId: string; planCode: string; periodEnd: Date; daysLeft: number }> {
    const [demo] = await tx
      .select()
      .from(plan)
      .where(and(eq(plan.kind, 'demo'), eq(plan.status, 'published')))
      .orderBy(asc(plan.sort))
      .limit(1);
    if (!demo?.demoDays) throw new ServiceUnavailableException({ message: 'No demo plan is published', code: 'DEMO_NOT_AVAILABLE' });

    const claimed = await tx
      .update(user)
      .set({ demoStartedAt: sql`now()` })
      .where(and(eq(user.id, userId), isNull(user.demoStartedAt)))
      .returning({ id: user.id });
    if (claimed.length === 0) {
      throw new ConflictException({ message: 'This mobile number has already used its demo', code: 'DEMO_ALREADY_USED' });
    }

    const now = new Date();
    const { periodEnd, accessUntil } = demoPeriod(now, demo.demoDays);
    const [row] = await tx
      .insert(subscription)
      .values({ orgId: ctx.orgId, planCode: demo.code, kind: 'demo', periodEnd, accessUntil, createdBy: userId })
      .returning();
    await this.grant(tx, ctx.orgId, row.id, demo.code, accessUntil);
    await this.audit.record(tx, ctx, { entity: 'subscription', entityId: row.id, action: 'start', after: { plan: demo.code, kind: 'demo', days: demo.demoDays, periodEnd } });
    return { subscriptionId: row.id, planCode: demo.code, periodEnd, daysLeft: accountAccess({ kind: 'demo', periodEnd, accessUntil }, now).daysLeft };
  }

  // ---- the account as the application sees it -------------------------------------

  async current(ctx: TenantContext): Promise<AccountView> {
    return withTenant(this.handle.db, ctx, (tx) => this.currentIn(tx, ctx.orgId));
  }

  /** The read-only gate: throws when the organisation may not be changed right now. */
  async requireWrite(ctx: TenantContext): Promise<void> {
    const access = await withTenant(this.handle.db, ctx, async (tx) => {
      const [active] = await tx
        .select({ kind: subscription.kind, periodEnd: subscription.periodEnd, accessUntil: subscription.accessUntil })
        .from(subscription)
        .where(and(eq(subscription.orgId, ctx.orgId), eq(subscription.status, 'active')));
      return accountAccess(active ?? null);
    });
    if (!access.canWrite) {
      const message = access.reason === 'DEMO_ENDED' ? 'The demo has ended; the account is read-only until a plan is chosen' : 'The account is read-only until its plan is renewed';
      throw new ForbiddenException({ message, code: 'ACCOUNT_READ_ONLY', reason: access.reason });
    }
  }

  // ---- paid plans ---------------------------------------------------------------------

  /** Start paying for a plan: the amount comes from the price in force; the owner pays on the provider's page. */
  async checkout(ctx: TenantContext, body: Record<string, unknown>) {
    await this.permissions.require(ctx, MANAGE);
    const planCode = typeof body['planCode'] === 'string' ? body['planCode'].trim().toUpperCase() : '';
    const period = body['period'];
    if (!planCode) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'planCode', message: 'Required' }] });
    if (period !== 'monthly' && period !== 'annual') throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'period', message: 'monthly or annual' }] });
    if (!this.provider.available) throw new ServiceUnavailableException({ message: 'Online payment is not configured', code: 'PAYMENTS_NOT_CONFIGURED' });

    const intent = await withTenant(this.handle.db, ctx, async (tx) => {
      const [offered] = await tx
        .select()
        .from(plan)
        .where(and(eq(plan.code, planCode), eq(plan.kind, 'paid'), eq(plan.status, 'published')));
      if (!offered) throw new NotFoundException({ message: 'This plan is not on offer', code: 'PLAN_NOT_AVAILABLE' });
      const [price] = await tx
        .select()
        .from(planPrice)
        .where(
          and(
            eq(planPrice.planCode, planCode),
            eq(planPrice.period, period),
            lte(planPrice.effectiveFrom, sql`current_date`),
            or(isNull(planPrice.effectiveTo), gte(planPrice.effectiveTo, sql`current_date`)),
          ),
        )
        .orderBy(desc(planPrice.effectiveFrom))
        .limit(1);
      if (!price) throw new NotFoundException({ message: 'No price is in force for this plan and period', code: 'PRICE_NOT_AVAILABLE' });
      const [created] = await tx
        .insert(paymentIntent)
        .values({ orgId: ctx.orgId, planCode, period, amount: price.amount, currency: price.currency, provider: this.provider.name, createdBy: ctx.userId })
        .returning();
      return created;
    });

    const started = await this.provider.createCheckout({ intentId: intent.id, orgId: ctx.orgId, planCode, period, amount: Number(intent.amount), currency: intent.currency });
    await withTenant(this.handle.db, ctx, (tx) => tx.update(paymentIntent).set({ providerRef: started.providerRef }).where(eq(paymentIntent.id, intent.id)));
    return {
      intentId: intent.id,
      planCode,
      period,
      amount: Number(intent.amount),
      currency: intent.currency,
      provider: this.provider.name,
      test: started.test === true,
      redirectUrl: started.redirectUrl ?? null,
    };
  }

  /**
   * Development provider only: the signed-in owner reports the outcome. A real
   * gateway reports it through a signed webhook instead (WSO-029). Applying the
   * same outcome twice changes nothing the second time.
   */
  async confirmTest(ctx: TenantContext, intentId: string, outcome: unknown) {
    if (this.provider.name !== 'test') throw new NotFoundException({ message: 'Not found', code: 'NOT_FOUND' });
    await this.permissions.require(ctx, MANAGE);
    if (!UUID.test(intentId)) throw new BadRequestException('intent id must be a UUID');
    if (outcome !== 'succeeded' && outcome !== 'failed') throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'outcome', message: 'succeeded or failed' }] });

    return withTenant(this.handle.db, ctx, async (tx) => {
      const [intent] = await tx
        .select()
        .from(paymentIntent)
        .where(and(eq(paymentIntent.id, intentId), eq(paymentIntent.orgId, ctx.orgId)))
        .for('update');
      if (!intent) throw new NotFoundException({ message: 'Payment not found', code: 'INTENT_NOT_FOUND' });
      if (intent.status === 'created') {
        if (outcome === 'succeeded') await this.activatePaid(tx, ctx, intent);
        else await tx.update(paymentIntent).set({ status: 'failed', confirmedAt: new Date() }).where(eq(paymentIntent.id, intent.id));
      }
      const [after] = await tx.select({ status: paymentIntent.status }).from(paymentIntent).where(eq(paymentIntent.id, intent.id));
      return { intentId: intent.id, status: after.status, ...(await this.currentIn(tx, ctx.orgId)) };
    });
  }

  // ---- helpers ---------------------------------------------------------------------------

  /** One transaction: the intent succeeds once, the current subscription closes, the paid one opens with its limits. */
  private async activatePaid(tx: Tx, ctx: TenantContext, intent: typeof paymentIntent.$inferSelect): Promise<void> {
    const [bought] = await tx.select().from(plan).where(eq(plan.code, intent.planCode));
    if (!bought) throw new NotFoundException({ message: 'This plan is not on offer', code: 'PLAN_NOT_AVAILABLE' });
    const [current] = await tx
      .select()
      .from(subscription)
      .where(and(eq(subscription.orgId, ctx.orgId), eq(subscription.status, 'active')))
      .for('update');

    const now = new Date();
    // A renewal paid before the period ends continues from that end; anything else starts now.
    const start = current?.kind === 'paid' && current.periodEnd.getTime() > now.getTime() ? current.periodEnd : now;
    if (current) {
      await tx
        .update(subscription)
        .set({ status: current.kind === 'demo' ? 'converted' : 'ended', updatedAt: now })
        .where(eq(subscription.id, current.id));
      await tx
        .update(entitlement)
        .set({ effectiveTo: sql`now()` })
        .where(and(eq(entitlement.subscriptionId, current.id), or(isNull(entitlement.effectiveTo), gt(entitlement.effectiveTo, sql`now()`))));
    }

    const { periodEnd, accessUntil } = paidPeriod(start, intent.period, bought.graceDays);
    const [opened] = await tx
      .insert(subscription)
      .values({ orgId: ctx.orgId, planCode: bought.code, kind: 'paid', period: intent.period, periodStart: start, periodEnd, accessUntil, paymentIntentId: intent.id, createdBy: ctx.userId })
      .returning();
    await this.grant(tx, ctx.orgId, opened.id, bought.code, accessUntil);
    await tx.update(paymentIntent).set({ status: 'succeeded', confirmedAt: now }).where(eq(paymentIntent.id, intent.id));
    await this.audit.record(tx, ctx, {
      entity: 'subscription',
      entityId: opened.id,
      action: 'activate',
      before: current ? { plan: current.planCode, kind: current.kind, status: 'active' } : undefined,
      after: { plan: bought.code, kind: 'paid', period: intent.period, amount: Number(intent.amount), currency: intent.currency, periodEnd, provider: intent.provider },
    });
  }

  /** Copy a plan's limits to entitlement rows that start now (database clock) and end with the subscription. */
  private async grant(tx: Tx, orgId: string, subscriptionId: string, planCode: string, until: Date): Promise<void> {
    const rows = await tx.select().from(planEntitlement).where(eq(planEntitlement.planCode, planCode));
    if (rows.length === 0) return;
    await tx.insert(entitlement).values(
      rows.map((r) => ({ orgId, subscriptionId, module: r.module, feature: r.feature, limitValue: r.limitValue, enabled: r.enabled, effectiveTo: until })),
    );
  }

  private async currentIn(tx: Tx, orgId: string): Promise<AccountView> {
    const rows = await tx
      .select({ s: subscription, planName: plan.name, planNameTa: plan.nameTa })
      .from(subscription)
      .innerJoin(plan, eq(plan.code, subscription.planCode))
      .where(eq(subscription.orgId, orgId))
      .orderBy(desc(subscription.createdAt));
    const view = (r: (typeof rows)[number]): SubscriptionView => ({
      id: r.s.id,
      kind: r.s.kind,
      planCode: r.s.planCode,
      planName: r.planName,
      planNameTa: r.planNameTa,
      period: r.s.period,
      status: r.s.status,
      periodStart: r.s.periodStart,
      periodEnd: r.s.periodEnd,
      accessUntil: r.s.accessUntil,
    });
    const active = rows.find((r) => r.s.status === 'active');
    return {
      subscription: active ? view(active) : null,
      access: accountAccess(active ? { kind: active.s.kind, periodEnd: active.s.periodEnd, accessUntil: active.s.accessUntil } : null),
      history: rows.map(view),
    };
  }
}
