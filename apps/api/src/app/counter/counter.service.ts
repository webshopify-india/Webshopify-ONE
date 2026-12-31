import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CounterGap, CounterHello, CounterItem, CounterItems, CounterPerson, CounterRate } from '@webshopify-one/contracts';
import { branch, membership, organisation, terminal, user, withTenant, type DbHandle } from '@webshopify-one/core';
import { hsnDigitsOf, makesEInvoices, stateName, toPaise, type TurnoverBand } from '@webshopify-one/tax';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { RescueKey } from './rescue-key';
import { ReturnsService } from './returns.service';
import { SettingsService } from '../settings/settings.service';
import type { DeviceContext } from '../tenant/tenant-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 500;

interface ItemRow extends Record<string, unknown> {
  variant_id: string;
  name: string;
  name_ta: string | null;
  hsn_code: string | null;
  unit: string;
  selling_price: string;
  mrp: string | null;
  tax_class: string;
  barcodes: string[];
  gone: boolean;
}

/** What a billing counter is told by the cloud (ADR-026). A device acts in its own shop and branch; the database fences the rest. */
@Injectable()
export class CounterService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly rescue: RescueKey,
    private readonly settings: SettingsService,
    private readonly returns: ReturnsService,
  ) {}

  async hello(device: DeviceContext, appVersion?: string, lastBill?: string): Promise<CounterHello> {
    return withTenant(this.handle.db, device, async (tx) => {
      const [found] = await tx
        .select({ org: organisation, branch, terminal })
        .from(terminal)
        .innerJoin(branch, eq(branch.id, terminal.branchId))
        .innerJoin(organisation, eq(organisation.id, terminal.orgId))
        .where(eq(terminal.id, device.terminalId));
      if (!found) throw new NotFoundException('Terminal not found');
      await tx.update(terminal).set({ lastSyncAt: new Date(), ...(appVersion ? { appVersion } : {}) }).where(eq(terminal.id, device.terminalId));
      const { org, branch: b, terminal: t } = found;
      const { line1, line2, city, pincode } = b.address as Partial<Record<'line1' | 'line2' | 'city' | 'pincode', string>>;
      const address = [line1, line2, [city, pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const state = stateName(b.stateCode);
      const gaps: CounterGap[] = [];
      if (!line1 || !city) gaps.push('ADDRESS');
      if (org.gstScheme !== 'unregistered' && !org.gstin) gaps.push('GSTIN');
      if (!state) gaps.push('STATE');
      // Bill numbers have room for one or two (Offline-Sync-Architecture §5); counters made before that was held to may have more.
      if (!/^[A-Z0-9]{1,2}$/.test(t.code)) gaps.push('COUNTER_CODE');
      if (b.status !== 'open') gaps.push('BRANCH_CLOSED');

      const rates = await tx.execute<{ code: string; rate: string; cess: string; from: string; to: string | null }>(sql`
        SELECT c.code, r.rate_percent AS rate, r.cess_percent AS cess, r.effective_from::text AS "from", r.effective_to::text AS "to"
        FROM tax.tax_rate r JOIN tax.tax_class c ON c.id = r.tax_class_id ORDER BY c.code, r.effective_from`);
      // Whoever may stand here: at work, with a PIN, and at this branch (an owner is at every one).
      const people = (await tx
        .select({ id: membership.id, name: user.name, role: membership.role, pin: membership.pinHash, scope: membership.branchScope })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(and(eq(membership.orgId, device.orgId), eq(membership.status, 'active'), isNotNull(membership.pinHash)))
        .orderBy(asc(user.name)))
        .filter((p) => p.role === 'owner' || !p.scope?.length || p.scope.includes(b.id))
        .map(({ id, name, role, pin }): CounterPerson => ({ id, name, role, pin: pin as string }));
      const said = (await this.settings.getIn(tx, device.orgId, 'gst.turnover')) as { band: TurnoverBand } | null;
      const isId = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(lastBill ?? '');
      const last = isId ? await tx.execute(sql`SELECT 1 FROM sales.counter_message WHERE org_id = ${device.orgId} AND key IN (${`${lastBill}:BillCreated:1`}, ${`${lastBill}:ShiftClosed:1`}, ${`${lastBill}:CreditNoteCreated:1`}, ${`${lastBill}:KadanReceived:1`}, ${`${lastBill}:CustomerCreated:1`})`) : null;
      return {
        turnover: said || org.gstScheme !== 'regular' ? { hsnDigits: hsnDigitsOf(said?.band ?? null), eInvoice: org.gstScheme === 'regular' && makesEInvoices(said?.band ?? null) } : null,
        rescueKey: this.rescue.public,
        returnedElsewhere: await this.returns.elsewhere(tx, device),
        hasLast: last === null || last.rows.length > 0,
        terminalId: t.id, branchCode: b.invoicePrefix, counterCode: t.code, counterName: t.name, branchName: b.name,
        shop: { name: org.tradeName, nameTa: org.tradeNameTa, address, state: state ?? '', stateCode: b.stateCode, taxMode: org.gstScheme, gstin: org.gstScheme === 'unregistered' ? null : org.gstin, fssai: b.fssaiNumber },
        gaps,
        discountPercent: Number(await this.settings.getIn(tx, device.orgId, 'bills.discount_percent')),
        people,
        lockMinutes: Number(await this.settings.getIn(tx, device.orgId, 'counter.lock_minutes')),
        shiftRequired: (await this.settings.getIn(tx, device.orgId, 'counter.shift_required')) === true,
        rates: rates.rows.map((r): CounterRate => ({ taxClassCode: r.code, ratePercent: Number(r.rate), cessPercent: Number(r.cess), effectiveFrom: r.from, effectiveTo: r.to })),
        now: new Date().toISOString(),
      };
    });
  }

  /**
   * Items in the order of their ids, a page at a time. The bookmark is the oldest open transaction at the first page
   * (migration 0016) with the name of this database before it: numbers of transactions mean nothing in another one, for
   * example after a backup was restored on a new server, and such a bookmark brings the whole list.
   */
  async items(device: DeviceContext, since?: string, after?: string): Promise<CounterItems> {
    if (after !== undefined && !UUID.test(after)) throw new BadRequestException('after must be an item id');
    return withTenant(this.handle.db, device, async (tx) => {
      const { rows: [here] } = await tx.execute<{ name: string; oldest: string }>(sql`
        SELECT (pg_control_system()).system_identifier || '.' || (SELECT oid FROM pg_database WHERE datname = current_database()) AS name, pg_snapshot_xmin(pg_current_snapshot())::text AS oldest`);
      const [, name, from] = /^(\d+\.\d+)-(\d{1,20})$/.exec(since ?? '') ?? [];
      const whole = name !== here.name;
      const { rows } = await tx.execute<ItemRow>(sql`
        SELECT v.id AS variant_id, p.name, p.name_ta, p.hsn_code, u.code AS unit, v.selling_price, v.mrp, c.code AS tax_class,
               (v.deleted_at IS NOT NULL OR p.deleted_at IS NOT NULL) AS gone,
               ARRAY(SELECT b.code FROM catalogue.barcode b WHERE b.variant_id = v.id ORDER BY b.is_primary DESC, b.code) AS barcodes
        FROM catalogue.variant v
        JOIN catalogue.product p ON p.id = v.product_id
        JOIN catalogue.unit u ON u.id = coalesce(v.unit_id, p.base_unit_id)
        JOIN tax.tax_class c ON c.id = p.tax_class_id
        WHERE v.org_id = ${device.orgId}
          AND ${whole ? sql`v.deleted_at IS NULL AND p.deleted_at IS NULL` : sql`v.changed_xid >= ${from}::xid8`}
          ${after ? sql`AND v.id > ${after}` : sql``}
        ORDER BY v.id LIMIT ${PAGE}`);
      return {
        whole,
        items: rows.filter((r) => !r.gone).map((r): CounterItem => ({
          variantId: r.variant_id, name: r.name, nameTa: r.name_ta, hsnCode: r.hsn_code, unit: r.unit, pricePaise: toPaise(Number(r.selling_price)), mrpPaise: r.mrp === null ? null : toPaise(Number(r.mrp)), taxClass: r.tax_class, barcodes: r.barcodes,
        })),
        gone: rows.filter((r) => r.gone).map((r) => r.variant_id),
        after: rows.length === PAGE ? rows[rows.length - 1].variant_id : null,
        bookmark: `${here.name}-${here.oldest}`,
      };
    });
  }
}
