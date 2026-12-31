import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { ProfitFigures, ProfitItem, ProfitReport } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { todayInIndia } from '@webshopify-one/inventory';
import { sql, type SQL } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { xlsx, type Cell } from '../reports/xlsx';
import { inBranches, monthEnd, type Span } from './span';

type Row = Record<string, unknown>;
interface Query { month?: string; branchId?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOP = 10;
const paise = (v: unknown) => Math.round(Number(v) * 100);
/** What one unit had cost when it moved; where nobody knew it then, what is known of it now. */
const costOf = sql`coalesce(m.cost_price, x.cost_price, v.cost_price)`;
const known = sql`JOIN catalogue.variant v ON v.id = m.variant_id LEFT JOIN inventory.batch x ON x.id = m.batch_id`;
const dayOf = sql`(m.created_at AT TIME ZONE 'Asia/Kolkata')::date`;

/** What the shop earned in a month: sales less what the goods had cost, less what was written off and spent (ADR-041). */
@Injectable()
export class ProfitService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
    private readonly audit: AuditService,
  ) {}

  async report(ctx: TenantContext, q: Query): Promise<ProfitReport> {
    await this.permissions.require(ctx, 'ledger.report.view');
    // What goods cost is told only to those who may see it.
    await this.permissions.require(ctx, 'catalogue.cost.view');
    const month = monthOf(q);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const s = spanOf(month, await this.access.within(tx, ctx, q.branchId || undefined));
      const { items, unknown } = await this.items(tx, ctx, s);
      const mine = inBranches(s.ids);
      const { rows: spent } = await tx.execute<Row>(sql`SELECT category, sum(amount) AS amount FROM ledger.expense e WHERE e.org_id = ${ctx.orgId} AND ${mine(sql`e.branch_id`)} AND e.cancelled_at IS NULL AND e.spent_on BETWEEN ${s.from} AND ${s.to} GROUP BY 1 ORDER BY 2 DESC, 1`);
      const { rows: [rest] } = await tx.execute<Row>(sql`
        SELECT (SELECT coalesce(sum(round(m.qty_delta * ${costOf}, 2)), 0) FROM inventory.stock_movement m ${known} WHERE m.org_id = ${ctx.orgId} AND ${mine(sql`m.branch_id`)} AND m.reason IN ('count', 'adjustment') AND ${dayOf} BETWEEN ${s.from} AND ${s.to}) AS found,
               (SELECT count(*)::int FROM sales.bill b WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date BETWEEN ${s.from} AND ${s.to} AND (b.shop->>'test')::boolean) AS tests`);
      const { rows: silent } = await tx.execute<Row>(sql`
        SELECT t.code FROM core.terminal t WHERE t.org_id = ${ctx.orgId} AND t.status = 'active' AND ${mine(sql`t.branch_id`)}
          AND (t.last_sync_at IS NULL OR t.last_sync_at < least(now() - interval '15 minutes', ((${s.to}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))) ORDER BY t.code`);
      return {
        month, branchId: q.branchId || null, now: await this.figures(tx, ctx, s), before: await this.figures(tx, ctx, spanOf(monthBefore(month), s.ids)),
        expenses: spent.map((e) => ({ category: e['category'] as ProfitReport['expenses'][number]['category'], amount: Number(e['amount']) })),
        best: items.filter((i) => i.gross > 0).slice(0, TOP), losing: items.filter((i) => i.gross < 0).reverse().slice(0, TOP), unknown,
        stockFound: Number(rest['found']), silent: silent.map((t) => t['code'] as string), testBills: rest['tests'] as number,
      };
    });
  }

  /** The months of the financial year up to this one, and every item of the month. */
  async workbook(ctx: TenantContext, q: Query): Promise<{ name: string; file: Buffer }> {
    await this.permissions.require(ctx, 'ledger.export');
    await this.permissions.require(ctx, 'catalogue.cost.view');
    const month = monthOf(q);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx, q.branchId || undefined);
      const months = [month];
      while (months[0].slice(5) !== '04') months.unshift(monthBefore(months[0]));
      const year: Array<[string, ProfitFigures]> = [];
      for (const m of months) year.push([m, await this.figures(tx, ctx, spanOf(m, ids))]);
      const { items, unknown } = await this.items(tx, ctx, spanOf(month, ids));
      await this.audit.record(tx, ctx, { entity: 'profit_report', entityId: q.branchId || ctx.orgId, action: 'exported', after: { month, items: items.length } });
      const money = (n: number): Cell => ({ paise: paise(n) });
      const col = (title: string, width = 14) => ({ title, width });
      const about = [`${ids === null ? 'The whole shop' : 'One branch or the branches of the person who made this file'}. From the shop's own books; to be checked by the accountant.`, 'Cost is what the goods had cost when they were sold. Not in the profit: interest, depreciation, taxes on income, and differences found when the stock was counted.'];
      const FIELDS: Array<[keyof ProfitFigures, string]> = [['sales', 'Sales, without GST, less returns'], ['cost', 'Cost of the goods sold'], ['gross', 'Gross profit'], ['writtenOff', 'Goods written off'], ['expenses', 'Expenses'], ['profit', 'Profit']];
      return {
        name: `Profit-${month}.xlsx`,
        file: xlsx([
          { name: 'Profit and loss', notes: about, columns: [col('', 36), ...year.map(([m]) => col(m)), col('Together')], rows: FIELDS.map(([f, title]) => [title, ...year.map(([, x]) => money(x[f])), money(year.reduce((n, [, x]) => n + paise(x[f]), 0) / 100)]) },
          { name: 'Items', notes: [`Items sold in ${month}`, ...(unknown.items.length ? [`${unknown.items.length} items without a cost price: their whole price counts as profit.`] : [])], columns: [col('Item', 40), col('Quantity'), col('Unit', 8), col('Sales'), col('Cost'), col('Gross profit')], rows: items.map((i) => [i.name, { milli: Math.round(i.qty * 1000) }, i.unit, money(i.sales), money(i.cost), money(i.gross)]) },
        ]),
      };
    });
  }

  private async figures(tx: Tx, ctx: TenantContext, s: Span): Promise<ProfitFigures> {
    const mine = inBranches(s.ids), org = ctx.orgId;
    const { rows: [r] } = await tx.execute<Row>(sql`
      SELECT (SELECT coalesce(sum(b.taxable_value + b.round_off), 0) FROM sales.bill b WHERE b.org_id = ${org} AND ${mine(sql`b.branch_id`)} AND b.bill_date BETWEEN ${s.from} AND ${s.to})
           - (SELECT coalesce(sum(n.taxable_value + n.round_off), 0) FROM sales.credit_note n WHERE n.org_id = ${org} AND ${mine(sql`n.branch_id`)} AND n.note_date BETWEEN ${s.from} AND ${s.to}) AS sales,
             (SELECT coalesce(sum(c.cost), 0) FROM (${this.moved(ctx, s)}) c) AS cost,
             (SELECT coalesce(-sum(round(m.qty_delta * ${costOf}, 2)), 0) FROM inventory.stock_movement m ${known} WHERE m.org_id = ${org} AND ${mine(sql`m.branch_id`)} AND m.reason = 'wastage' AND ${dayOf} BETWEEN ${s.from} AND ${s.to}) AS written_off,
             (SELECT coalesce(sum(e.amount), 0) FROM ledger.expense e WHERE e.org_id = ${org} AND ${mine(sql`e.branch_id`)} AND e.cancelled_at IS NULL AND e.spent_on BETWEEN ${s.from} AND ${s.to}) AS expenses`);
    const [sales, cost, writtenOff, expenses] = ['sales', 'cost', 'written_off', 'expenses'].map((k) => paise(r[k]));
    return { sales: sales / 100, cost: cost / 100, gross: (sales - cost) / 100, writtenOff: writtenOff / 100, expenses: expenses / 100, profit: (sales - cost - writtenOff - expenses) / 100 };
  }

  /** What bills took from the stock and credit notes put back, by the day on the document: a bill may arrive days later. */
  private moved(ctx: TenantContext, s: Span): SQL {
    const mine = inBranches(s.ids);
    return sql`
      SELECT m.variant_id, -m.qty_delta AS qty, round(-m.qty_delta * ${costOf}, 2) AS cost FROM sales.bill b JOIN inventory.stock_movement m ON m.org_id = b.org_id AND m.ref_type = 'bill' AND m.ref_id = b.id AND m.reason = 'sale' ${known}
      WHERE b.org_id = ${ctx.orgId} AND ${mine(sql`b.branch_id`)} AND b.bill_date BETWEEN ${s.from} AND ${s.to}
      UNION ALL
      SELECT m.variant_id, -m.qty_delta, round(-m.qty_delta * ${costOf}, 2) FROM sales.credit_note n JOIN inventory.stock_movement m ON m.org_id = n.org_id AND m.ref_type = 'credit_note' AND m.ref_id = n.id AND m.reason = 'return' ${known}
      WHERE n.org_id = ${ctx.orgId} AND ${mine(sql`n.branch_id`)} AND n.note_date BETWEEN ${s.from} AND ${s.to}`;
  }

  /** Each item sold or returned in the period, the most profitable first. */
  private async items(tx: Tx, ctx: TenantContext, s: Span): Promise<{ items: ProfitItem[]; unknown: ProfitReport['unknown'] }> {
    const mine = inBranches(s.ids), org = ctx.orgId;
    const { rows } = await tx.execute<Row>(sql`
      WITH sold AS (
        SELECT variant_id, sum(qty) AS qty, sum(sales) AS sales FROM (
          SELECT l.variant_id, l.qty, l.taxable_value AS sales FROM sales.bill b JOIN sales.bill_line l ON l.org_id = b.org_id AND l.bill_id = b.id WHERE b.org_id = ${org} AND ${mine(sql`b.branch_id`)} AND b.bill_date BETWEEN ${s.from} AND ${s.to}
          UNION ALL
          SELECT l.variant_id, -c.qty, -c.taxable_value FROM sales.credit_note n JOIN sales.credit_line c ON c.org_id = n.org_id AND c.note_id = n.id JOIN sales.bill_line l ON l.org_id = c.org_id AND l.bill_id = c.bill_id AND l.line_no = c.line_no WHERE n.org_id = ${org} AND ${mine(sql`n.branch_id`)} AND n.note_date BETWEEN ${s.from} AND ${s.to}
        ) d GROUP BY 1
      ), cost AS (SELECT variant_id, sum(cost) AS cost, bool_or(cost IS NULL) AS unknown FROM (${this.moved(ctx, s)}) m GROUP BY 1)
      SELECT d.variant_id, p.name, p.name_ta, u.code AS unit, d.qty, d.sales, coalesce(c.cost, 0) AS cost, coalesce(c.unknown, false) AS unknown
      FROM sold d JOIN catalogue.variant v ON v.id = d.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id LEFT JOIN cost c ON c.variant_id = d.variant_id
      ORDER BY d.sales - coalesce(c.cost, 0) DESC, p.name, d.variant_id`);
    const items = rows.map((r) => ({ variantId: r['variant_id'] as string, name: r['name'] as string, nameTa: r['name_ta'] as string | null, unit: r['unit'] as string, qty: Number(r['qty']), sales: Number(r['sales']), cost: Number(r['cost']), gross: (paise(r['sales']) - paise(r['cost'])) / 100, unknown: r['unknown'] as boolean }));
    const without = items.filter((i) => i.unknown);
    return {
      items: items.map(({ unknown: _, ...i }) => i),
      unknown: { sales: without.reduce((n, i) => n + paise(i.sales), 0) / 100, items: without.slice(0, 50).map(({ variantId, name, nameTa }) => ({ variantId, name, nameTa })) },
    };
  }
}

function monthOf(q: Query): string {
  const month = q.month || todayInIndia().slice(0, 7);
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month > todayInIndia().slice(0, 7)) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'month', message: 'A month that has begun, as 2026-12' }] });
  if (q.branchId && !UUID.test(q.branchId)) throw new BadRequestException('branchId must be a UUID');
  return month;
}
const spanOf = (month: string, ids: Span['ids']): Span => ({ from: `${month}-01`, to: monthEnd(month), ids });
const monthBefore = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
