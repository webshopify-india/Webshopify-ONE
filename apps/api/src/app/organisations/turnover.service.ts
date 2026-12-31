import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { TurnoverView } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext } from '@webshopify-one/core';
import { todayInIndia } from '@webshopify-one/inventory';
import { TURNOVER_BANDS, hsnDigitsOf, yearName, yearOf, type TurnoverBand } from '@webshopify-one/tax';
import { sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { SettingsService } from '../settings/settings.service';

/** One question a year to a shop under regular GST: how big was the turnover (ADR-044). */
@Injectable()
export class TurnoverService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async view(ctx: TenantContext): Promise<TurnoverView> {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const said = (await this.settings.getIn(tx, ctx.orgId, 'gst.turnover')) as { band: TurnoverBand; year: number } | null;
      const { rows: [org] } = await tx.execute<{ scheme: string }>(sql`SELECT gst_scheme AS scheme FROM core.organisation WHERE id = ${ctx.orgId}`);
      const { rows: [short] } = await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM catalogue.product p JOIN tax.tax_class c ON c.id = p.tax_class_id
        WHERE p.org_id = ${ctx.orgId} AND p.deleted_at IS NULL AND c.code NOT IN ('NIL', 'EXEMPT') AND length(coalesce(p.hsn_code, '')) < ${hsnDigitsOf(said?.band ?? null)}`);
      const year = yearOf(todayInIndia()), asked = org.scheme === 'regular';
      return { asked, band: said?.band ?? null, answeredFor: said ? yearName(said.year - 1) : null, lastYear: yearName(year - 1), due: asked && said?.year !== year, shortHsn: asked ? short.n : 0 };
    });
  }

  async say(ctx: TenantContext, band: unknown): Promise<TurnoverView> {
    if (!(TURNOVER_BANDS as readonly unknown[]).includes(band)) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'band', message: 'One of the three answers' }] });
    // The year it is said in goes with it: in April the last year is another one.
    await this.settings.set(ctx, 'gst.turnover', { band, year: yearOf(todayInIndia()) });
    return this.view(ctx);
  }
}
