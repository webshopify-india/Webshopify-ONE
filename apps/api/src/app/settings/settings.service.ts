import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { setting, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';

/**
 * Organisation settings as effective-dated rows (core.setting): a change is a
 * new row, never an edit, so the value in force on any day can be replayed.
 * Only keys in this registry can be set; each has a default and a validator.
 */
export const SETTINGS: Record<string, { default: unknown; describe: string; valid: (v: unknown) => boolean }> = {
  'inventory.negative_stock': {
    default: 'warn',
    describe: 'What happens when a movement would take stock below zero: allow, warn (default, shown as an exception) or block',
    valid: (v) => v === 'allow' || v === 'warn' || v === 'block',
  },
  'inventory.expiry_alert_days': {
    default: 30,
    describe: 'How many days ahead a batch counts as near its expiry date: a whole number from 1 to 365 (30 by default)',
    valid: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365,
  },
};

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  /** Every known key with the value in force (default when never set). */
  async all(ctx: TenantContext): Promise<Record<string, unknown>> {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(SETTINGS)) out[key] = await this.getIn(tx, ctx.orgId, key);
      return out;
    });
  }

  /** The value of one key inside an existing transaction. */
  async getIn(tx: Tx, orgId: string, key: string): Promise<unknown> {
    const def = SETTINGS[key];
    if (!def) throw new BadRequestException({ message: `Unknown setting ${key}`, code: 'UNKNOWN_SETTING' });
    const [row] = await tx
      .select({ value: setting.value })
      .from(setting)
      .where(and(eq(setting.orgId, orgId), eq(setting.scope, 'org'), isNull(setting.scopeId), eq(setting.key, key)))
      .orderBy(desc(setting.effectiveFrom), desc(setting.createdAt))
      .limit(1);
    return row ? row.value : def.default;
  }

  /** Owners only (core.setting.manage): append a new value and audit it. */
  async set(ctx: TenantContext, key: string, value: unknown): Promise<{ key: string; value: unknown }> {
    const def = SETTINGS[key];
    if (!def) throw new BadRequestException({ message: `Unknown setting ${key}`, code: 'UNKNOWN_SETTING' });
    if (!def.valid(value)) throw new BadRequestException({ message: `Invalid value for ${key}: ${def.describe}`, code: 'INVALID_SETTING' });
    await this.permissions.require(ctx, 'core.setting.manage');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const before = await this.getIn(tx, ctx.orgId, key);
      const [row] = await tx.insert(setting).values({ orgId: ctx.orgId, scope: 'org', key, value }).returning();
      await this.audit.record(tx, ctx, { entity: 'setting', entityId: row.id, action: 'update', before: { key, value: before }, after: { key, value } });
      return { key, value };
    });
  }
}
