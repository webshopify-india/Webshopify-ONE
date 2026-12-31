import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { parsePackDeclarations } from '@webshopify-one/catalogue';
import { setting, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { TURNOVER_BANDS } from '@webshopify-one/tax';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';

/**
 * Organisation settings as effective-dated rows (core.setting): a change is a
 * new row, never an edit, so the value in force on any day can be replayed.
 * Only keys in this registry can be set; each has a default and a validator.
 * A value with parts also has `clean`: what is stored is what was checked, not
 * whatever else came with it.
 */
export const SETTINGS: Record<string, { default: unknown; describe: string; valid: (v: unknown) => boolean; clean?: (v: unknown) => unknown }> = {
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
  'bills.discount_percent': {
    default: 0,
    describe: 'The most a billing counter may take off an item or a bill, in percent: a whole number from 0 (no discounts, the default) to 90',
    valid: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 90,
  },
  'bills.share_days': {
    default: 30,
    describe: 'For how many days a link to a bill works: a whole number from 1 to 365 (30 by default)',
    valid: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365,
  },
  'counter.lock_minutes': {
    default: 10,
    describe: 'After how many minutes without a touch a counter asks for a PIN again: a whole number from 1 to 120 (10 by default)',
    valid: (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 120,
  },
  'counter.shift_required': {
    default: false,
    describe: 'Whether a counter makes bills only while a shift is open: true or false (the default)',
    valid: (v) => typeof v === 'boolean',
  },
  'gst.turnover': {
    default: null,
    describe: 'How the turnover stands to five crore rupees, and the financial year it was said in. Set through PUT /organisations/turnover, which adds the year',
    valid: (v) => typeof v === 'object' && v !== null && (TURNOVER_BANDS as readonly unknown[]).includes((v as { band?: unknown }).band) && Number.isInteger((v as { year?: unknown }).year),
    clean: (v) => ({ band: (v as { band: string }).band, year: (v as { year: number }).year }),
  },
  'labels.pack_declarations': {
    default: null,
    describe:
      'What the shop declares on every pack it makes up (Legal Metrology rules 6 and 10): packerName, packerAddress with street, city, State and PIN code, careName, careAddress (empty when it is the packer\'s), carePhone and careEmail',
    valid: (v) => parsePackDeclarations(v).errors.length === 0,
    clean: (v) => parsePackDeclarations(v).value,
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
  async set(ctx: TenantContext, key: string, sent: unknown): Promise<{ key: string; value: unknown }> {
    const def = SETTINGS[key];
    if (!def) throw new BadRequestException({ message: `Unknown setting ${key}`, code: 'UNKNOWN_SETTING' });
    if (!def.valid(sent)) throw new BadRequestException({ message: `Invalid value for ${key}: ${def.describe}`, code: 'INVALID_SETTING' });
    await this.permissions.require(ctx, 'core.setting.manage');
    const value = def.clean ? def.clean(sent) : sent;
    return withTenant(this.handle.db, ctx, async (tx) => {
      const before = await this.getIn(tx, ctx.orgId, key);
      const [row] = await tx.insert(setting).values({ orgId: ctx.orgId, scope: 'org', key, value }).returning();
      await this.audit.record(tx, ctx, { entity: 'setting', entityId: row.id, action: 'update', before: { key, value: before }, after: { key, value } });
      return { key, value };
    });
  }
}
