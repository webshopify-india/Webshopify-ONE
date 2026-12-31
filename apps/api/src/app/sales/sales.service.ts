import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CreditRow, PayMode, Sale, SaleRow, SalesDay, ShiftRow, ShiftsDay } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { isCalendarDay, todayInIndia } from '@webshopify-one/inventory';
import { stateName } from '@webshopify-one/tax';
import { sql, type SQL } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';

const VIEW = 'sales.bill.view';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 100;

type Row = Record<string, unknown>;
const at = (v: unknown) => new Date(v as string).toISOString();
const inBranches = (column: SQL, ids: readonly string[] | null): SQL => (ids === null ? sql`true` : ids.length === 0 ? sql`false` : sql`${column} IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`);

/** What the counters sold, for the owner, the manager of a branch and the accountant. */
@Injectable()
export class SalesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
  ) {}

  /** One day at the caller's branches, the latest bill first; or, with a number, the bills that bear it, of any day. */
  async day(ctx: TenantContext, q: { branchId?: string; day?: string; number?: string; before?: string }): Promise<SalesDay> {
    await this.permissions.require(ctx, VIEW);
    if (q.branchId && !UUID.test(q.branchId)) throw new BadRequestException('branchId must be a UUID');
    if (q.before && !UUID.test(q.before)) throw new BadRequestException('before must be a bill id');
    const day = q.day || todayInIndia();
    if (!isCalendarDay(day)) throw new BadRequestException('day must be a calendar day, YYYY-MM-DD');
    const number = q.number?.trim().toUpperCase() ?? '';
    if (number && !/^[A-Z0-9/]{1,16}$/.test(number)) throw new BadRequestException({ message: 'Not a bill number', code: 'BILL_NUMBER' });

    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx, q.branchId);
      const which = sql`b.org_id = ${ctx.orgId} AND ${inBranches(sql`b.branch_id`, ids)} AND ${number ? sql`position(${number} IN b.number) > 0` : sql`b.bill_date = ${day}`}`;
      const { rows } = await tx.execute<Row>(sql`
        SELECT b.id, b.number, b.bill_date::text AS bill_date, b.made_at, t.code AS counter, b.grand_total, b.recipient->>'name' AS buyer, b.made_by_name AS by_name, coalesce((b.shop->>'test')::boolean, false) AS test,
               (SELECT count(*)::int FROM sales.bill_line l WHERE l.org_id = b.org_id AND l.bill_id = b.id) AS items,
               ARRAY(SELECT DISTINCT p.mode FROM sales.bill_payment p WHERE p.org_id = b.org_id AND p.bill_id = b.id ORDER BY 1) AS modes
        FROM sales.bill b JOIN core.terminal t ON t.id = b.terminal_id
        WHERE ${which} ${q.before ? sql`AND (b.made_at, b.id) < (SELECT x.made_at, x.id FROM sales.bill x WHERE x.org_id = ${ctx.orgId} AND x.id = ${q.before})` : sql``}
        ORDER BY b.made_at DESC, b.id DESC LIMIT ${PAGE}`);
      const bills = rows.map((r): SaleRow => ({
        id: r['id'] as string, number: r['number'] as string, billDate: r['bill_date'] as string, madeAt: at(r['made_at']), counter: r['counter'] as string, items: r['items'] as number, grandTotal: Number(r['grand_total']), modes: r['modes'] as PayMode[], buyer: r['buyer'] as string | null, by: r['by_name'] as string | null, test: r['test'] as boolean,
      }));

      let totals: SalesDay['totals'] = null;
      if (!number) {
        const { rows: [sum] } = await tx.execute<Row>(sql`SELECT count(*)::int AS bills, coalesce(sum(taxable_value), 0) AS taxable, coalesce(sum(cgst + sgst + igst), 0) AS tax, coalesce(sum(cess), 0) AS cess, coalesce(sum(grand_total), 0) AS grand FROM sales.bill b WHERE ${which}`);
        const { rows: paid } = await tx.execute<Row>(sql`
          SELECT p.mode, sum(p.amount) AS amount, coalesce(sum(p.amount) FILTER (WHERE p.unverified), 0) AS unverified
          FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id WHERE ${which}
          GROUP BY 1 ORDER BY array_position(ARRAY['cash', 'upi', 'card', 'kadan'], p.mode)`);
        const { rows: [back] } = await tx.execute<Row>(sql`SELECT count(*)::int AS notes, coalesce(sum(grand_total), 0) AS amount, coalesce(sum(taxable_value), 0) AS taxable, coalesce(sum(cgst + sgst + igst), 0) AS tax, coalesce(sum(cess), 0) AS cess FROM sales.credit_note n WHERE n.org_id = ${ctx.orgId} AND ${inBranches(sql`n.branch_id`, ids)} AND n.note_date = ${day}`);
        totals = { bills: sum['bills'] as number, taxableValue: Number(sum['taxable']), tax: Number(sum['tax']), cess: Number(sum['cess']), grandTotal: Number(sum['grand']), byMode: paid.map((p) => ({ mode: p['mode'] as PayMode, amount: Number(p['amount']), unverified: Number(p['unverified']) })),
          returned: { notes: back['notes'] as number, amount: Number(back['amount']), taxableValue: Number(back['taxable']), tax: Number(back['tax']), cess: Number(back['cess']) } };
      }

      const { rows: counters } = await tx.execute<Row>(sql`SELECT t.code, t.name, t.last_sync_at FROM core.terminal t WHERE t.org_id = ${ctx.orgId} AND t.status = 'active' AND ${inBranches(sql`t.branch_id`, ids)} ORDER BY t.code`);
      // A refused body can be anything: only what looks like a number or a sum is read out of it.
      const { rows: refused } = await tx.execute<Row>(sql`
        SELECT m.key, m.reason, t.code AS counter, m.received_at, CASE WHEN m.body->>'number' ~ '^[A-Z0-9/]{1,16}$' THEN m.body->>'number' END AS number,
               CASE WHEN jsonb_typeof(m.body->'grandPaise') = 'number' THEN (m.body->>'grandPaise')::numeric / 100 END AS grand
        FROM sales.counter_message m JOIN core.terminal t ON t.id = m.terminal_id
        WHERE m.org_id = ${ctx.orgId} AND m.status = 'refused' AND ${inBranches(sql`t.branch_id`, ids)} ORDER BY m.received_at DESC LIMIT 50`);
      return {
        day,
        totals,
        returns: q.before ? [] : await this.credits(tx, ctx, sql`${inBranches(sql`n.branch_id`, ids)} AND ${number ? sql`(position(${number} IN n.number) > 0 OR position(${number} IN b.number) > 0)` : sql`n.note_date = ${day}`}`),
        bills,
        before: rows.length === PAGE ? bills[bills.length - 1].id : null,
        counters: counters.map((c) => ({ code: c['code'] as string, name: c['name'] as string, lastHeardAt: c['last_sync_at'] ? at(c['last_sync_at']) : null })),
        refused: refused.map((r) => ({ key: r['key'] as string, reason: r['reason'] as string, counter: r['counter'] as string, number: r['number'] as string | null, grandTotal: r['grand'] === null ? null : Number(r['grand']), receivedAt: at(r['received_at']) })),
      };
    });
  }

  private async customerOf(tx: Tx, ctx: TenantContext, id: string | null): Promise<Sale['customer']> {
    if (!id) return null;
    const { rows: [c] } = await tx.execute<Row>(sql`SELECT name, name_ta FROM crm.customer WHERE org_id = ${ctx.orgId} AND id = ${id}`);
    return { id, name: c['name'] as string, nameTa: c['name_ta'] as string | null };
  }

  private async credits(tx: Tx, ctx: TenantContext, which: SQL): Promise<CreditRow[]> {
    const { rows } = await tx.execute<Row>(sql`
      SELECT n.*, n.recipient->>'name' AS buyer, b.number AS bill_number, t.code AS counter,
             (SELECT jsonb_agg(jsonb_build_object('name', l.name, 'nameTa', l.name_ta, 'unit', l.unit, 'qty', c.qty, 'lineTotal', c.line_total) ORDER BY c.line_no) FROM sales.credit_line c JOIN sales.bill_line l USING (org_id, bill_id, line_no) WHERE c.org_id = n.org_id AND c.note_id = n.id) AS lines
      FROM sales.credit_note n JOIN sales.bill b ON b.org_id = n.org_id AND b.id = n.bill_id JOIN core.terminal t ON t.id = n.terminal_id
      WHERE n.org_id = ${ctx.orgId} AND ${which} ORDER BY n.made_at DESC, n.id DESC LIMIT ${PAGE}`);
    return rows.map((r) => ({
      id: r['id'] as string, number: r['number'] as string, madeAt: at(r['made_at']), counter: r['counter'] as string, billId: r['bill_id'] as string, billNumber: r['bill_number'] as string, amount: Number(r['grand_total']), mode: r['refund_mode'] as CreditRow['mode'], reason: r['reason'] as string, restocked: r['restocked'] as boolean,
      by: r['made_by_name'] as string | null, approvedBy: r['approved_by_name'] as string | null, buyer: r['buyer'] as string | null, lines: r['lines'] as CreditRow['lines'],
    }));
  }

  /** The shifts closed on a day at the caller's branches: what should have been in each drawer, and what was. */
  async shifts(ctx: TenantContext, q: { branchId?: string; day?: string }): Promise<ShiftsDay> {
    await this.permissions.require(ctx, VIEW);
    if (q.branchId && !UUID.test(q.branchId)) throw new BadRequestException('branchId must be a UUID');
    const day = q.day || todayInIndia();
    if (!isCalendarDay(day)) throw new BadRequestException('day must be a calendar day, YYYY-MM-DD');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx, q.branchId);
      const from = sql`(${day}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`;
      const { rows } = await tx.execute<Row>(sql`
        SELECT s.*, t.code AS counter, (SELECT count(*)::int FROM sales.bill b WHERE b.org_id = s.org_id AND b.shift_id = s.id) AS arrived,
               coalesce((SELECT jsonb_agg(jsonb_build_object('at', m.at, 'by', m.by_name, 'amount', m.amount, 'reason', m.reason) ORDER BY m.line_no) FROM sales.cash_move m WHERE m.org_id = s.org_id AND m.shift_id = s.id), '[]') AS moves
        FROM sales.shift s JOIN core.terminal t ON t.id = s.terminal_id
        WHERE s.org_id = ${ctx.orgId} AND ${inBranches(sql`s.branch_id`, ids)} AND s.closed_at >= ${from} AND s.closed_at < ${from} + interval '1 day'
        ORDER BY s.closed_at DESC, s.id DESC LIMIT ${PAGE}`);
      const { rows: [outside] } = await tx.execute<Row>(sql`
        SELECT count(DISTINCT b.id)::int AS bills, coalesce(sum(p.amount) FILTER (WHERE p.mode = 'cash'), 0) AS cash
        FROM sales.bill b LEFT JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id
        WHERE b.org_id = ${ctx.orgId} AND ${inBranches(sql`b.branch_id`, ids)} AND b.bill_date = ${day} AND b.shift_id IS NULL`);
      return {
        day,
        shifts: rows.map((r): ShiftRow => ({
          id: r['id'] as string, counter: r['counter'] as string, openedAt: at(r['opened_at']), openedBy: r['opened_by_name'] as string | null, closedAt: at(r['closed_at']), closedBy: r['closed_by_name'] as string | null, bills: r['bills'] as number, arrived: r['arrived'] as number, sales: Number(r['sales']),
          byMode: r['by_mode'] as ShiftRow['byMode'], opening: Number(r['opening']), cashSales: Number(r['cash_sales']), returns: r['returns'] as number, returnsTotal: Number(r['returns_total']), cashReturns: Number(r['cash_returns']), received: Number(r['received_total']), cashReceived: Number(r['cash_received']), expected: Number(r['expected']), counted: Number(r['counted']), firstCount: Number(r['first_count']), reason: r['reason'] as string | null,
          moves: (r['moves'] as ShiftRow['moves']).map((m) => ({ ...m, at: at(m.at) })),
        })),
        outside: { bills: outside['bills'] as number, cash: Number(outside['cash']) },
      };
    });
  }

  /** One bill as it was printed: its own words, not the catalogue's of today. */
  async bill(ctx: TenantContext, id: string): Promise<Sale> {
    await this.permissions.require(ctx, VIEW);
    if (!UUID.test(id)) throw new BadRequestException('id must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx);
      const { rows: [b] } = await tx.execute<Row>(sql`SELECT b.*, b.bill_date::text AS day, t.code AS counter FROM sales.bill b JOIN core.terminal t ON t.id = b.terminal_id WHERE b.org_id = ${ctx.orgId} AND b.id = ${id} AND ${inBranches(sql`b.branch_id`, ids)}`);
      if (!b) throw new NotFoundException({ message: 'Bill not found', code: 'BILL_NOT_FOUND' });
      const { rows: lines } = await tx.execute<Row>(sql`SELECT * FROM sales.bill_line WHERE org_id = ${ctx.orgId} AND bill_id = ${id} ORDER BY line_no`);
      const { rows: payments } = await tx.execute<Row>(sql`SELECT * FROM sales.bill_payment WHERE org_id = ${ctx.orgId} AND bill_id = ${id} ORDER BY line_no`);
      const shop = b['shop'] as Sale['shop'] & { test?: boolean };
      return {
        id, number: b['number'] as string, billDate: b['day'] as string, madeAt: at(b['made_at']), receivedAt: at(b['received_at']), counter: b['counter'] as string, branchId: b['branch_id'] as string, by: b['made_by_name'] as string | null, approvedBy: b['approved_by_name'] as string | null, docType: b['doc_type'] as Sale['docType'], test: shop.test === true,
        taxableValue: Number(b['taxable_value']), cgst: Number(b['cgst']), sgst: Number(b['sgst']), igst: Number(b['igst']), placeOfSupply: b['place_of_supply'] === null ? null : { stateCode: b['place_of_supply'] as string, state: stateName(b['place_of_supply'] as string) ?? '' }, cess: Number(b['cess']), roundOff: Number(b['round_off']), grandTotal: Number(b['grand_total']),
        shop: { name: shop.name, nameTa: shop.nameTa ?? null, address: shop.address, state: shop.state, stateCode: shop.stateCode, gstin: shop.gstin ?? null },
        recipient: b['recipient'] as Sale['recipient'],
        customer: await this.customerOf(tx, ctx, b['customer_id'] as string | null),
        returns: await this.credits(tx, ctx, sql`n.bill_id = ${id}`),
        lines: lines.map((l) => ({
          lineNo: l['line_no'] as number, name: l['name'] as string, nameTa: l['name_ta'] as string | null, unit: l['unit'] as string, hsnCode: l['hsn_code'] as string | null, qty: Number(l['qty']), unitPrice: Number(l['unit_price']), mrp: l['mrp'] === null ? null : Number(l['mrp']), discount: Number(l['discount']),
          taxRatePercent: Number(l['tax_rate_percent']), cessPercent: Number(l['cess_percent']), taxableValue: Number(l['taxable_value']), lineTotal: Number(l['line_total']),
        })),
        payments: payments.map((p) => ({ mode: p['mode'] as PayMode, amount: Number(p['amount']), tendered: p['tendered'] === null ? null : Number(p['tendered']), unverified: p['unverified'] as boolean })),
      };
    });
  }
}
