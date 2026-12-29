import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { entitlement, type TenantContext, type Tx } from '@webshopify-one/core';
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';

/**
 * Plan entitlements (F-ADMIN-006, Multi-Tenant-Architecture §5): module and
 * feature switches with numeric limits and effective dates. New organisations
 * are seeded with the trial defaults below; add-ons and plan changes insert
 * newer rows with later effective_from, so limits are always resolved by date.
 */
export interface EntitlementDefault {
  module: string;
  feature: string;
  limitValue?: number;
  enabled?: boolean;
}

/** Trial defaults: Retail-level limits (Docs/Product/Product-Scope.md §3). Prices and plans are hypotheses until G04. */
export const TRIAL_DEFAULTS: EntitlementDefault[] = [
  { module: 'ADMIN', feature: 'branches', limitValue: 3 },
  { module: 'POS', feature: 'terminals_per_branch', limitValue: 1 },
  { module: 'ADMIN', feature: 'users', limitValue: 10 },
  { module: 'SITES', feature: 'custom_domain', enabled: true },
  { module: 'STORE', feature: 'online_orders', enabled: true },
];

@Injectable()
export class EntitlementsService {
  /** Insert the trial defaults for a new organisation (inside its creation transaction). */
  async seedDefaults(tx: Tx, ctx: TenantContext): Promise<void> {
    await tx.insert(entitlement).values(
      TRIAL_DEFAULTS.map((d) => ({
        orgId: ctx.orgId,
        module: d.module,
        feature: d.feature,
        limitValue: d.limitValue,
        enabled: d.enabled ?? true,
      })),
    );
  }

  /** The row in force now for a module feature, or undefined when none exists. */
  async current(tx: Tx, ctx: TenantContext, module: string, feature: string) {
    const [row] = await tx
      .select()
      .from(entitlement)
      .where(
        and(
          eq(entitlement.orgId, ctx.orgId),
          eq(entitlement.module, module),
          eq(entitlement.feature, feature),
          lte(entitlement.effectiveFrom, sql`now()`),
          or(isNull(entitlement.effectiveTo), gt(entitlement.effectiveTo, sql`now()`)),
        ),
      )
      .orderBy(sql`${entitlement.effectiveFrom} desc`)
      .limit(1);
    return row;
  }

  /** Throw 403 when a feature is switched off for the organisation. */
  async requireEnabled(tx: Tx, ctx: TenantContext, module: string, feature: string): Promise<void> {
    const row = await this.current(tx, ctx, module, feature);
    if (!row || !row.enabled) {
      throw new ForbiddenException(`${module}.${feature} is not included in this organisation's plan`);
    }
  }

  /** Throw 409 when adding one more would exceed the limit in force. */
  async requireBelowLimit(tx: Tx, ctx: TenantContext, module: string, feature: string, currentCount: number): Promise<void> {
    const row = await this.current(tx, ctx, module, feature);
    if (!row || !row.enabled) {
      throw new ForbiddenException(`${module}.${feature} is not included in this organisation's plan`);
    }
    if (row.limitValue !== null && row.limitValue !== undefined && currentCount >= row.limitValue) {
      throw new ConflictException({ message: `Plan limit reached: ${module}.${feature} allows ${row.limitValue}`, code: 'PLAN_LIMIT', feature: `${module}.${feature}`, limit: row.limitValue });
    }
  }
}
