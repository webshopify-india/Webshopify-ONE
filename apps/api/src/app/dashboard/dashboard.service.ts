import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Dashboard, DashboardSales, PayMode } from '@webshopify-one/contracts';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { todayInIndia } from '@webshopify-one/inventory';
import { sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { inBranches } from '../ledger/span';

type Row = Record<string, unknown>;
type Branches = readonly string[] | null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHOWN = 5;

/** The first page in one question: a phone on a slow line asks once, and is sent sums and five names, not lists (ADR-048). */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly access: BranchAccessService,
  ) {}

  async today(ctx: TenantContext, branchId?: string): Promise<Dashboard> {
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    const [sales, stock, kadan, orders] = await Promise.all(['sales.bill.view', 'inventory.stock.view', 'crm.customer.view', 'sites.order.manage'].map((p) => this.permissions.has(ctx, p)));
    const day = todayInIndia();
    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx, branchId || undefined);
      const { rows: [first] } = await tx.execute<Row>(sql`SELECT EXISTS (SELECT 1 FROM sales.bill WHERE org_id = ${ctx.orgId}) AS started`);
      return { day, at: new Date().toISOString(), started: first['started'] as boolean, sales: sales ? await this.sales(tx, ctx, ids, day) : null, stock: stock ? await this.stock(tx, ctx, ids) : null, kadan: kadan ? await this.kadan(tx, ctx) : null, orders: orders ? await this.orders(tx, ctx) : null };
    });
  }

  private async sales(tx: Tx, ctx: TenantContext, ids: Branches, day: string): Promise<DashboardSales> {
    const mine = inBranches(ids), org = ctx.orgId;
    const ofDay = sql`b.org_id = ${org} AND ${mine(sql`b.branch_id`)} AND b.bill_date = ${day}`;
    const { rows: [sum] } = await tx.execute<Row>(sql`
      SELECT (SELECT count(*)::int FROM sales.bill b WHERE ${ofDay}) AS bills,
             (SELECT coalesce(sum(b.grand_total), 0) FROM sales.bill b WHERE ${ofDay}) AS amount,
             (SELECT count(*)::int FROM sales.credit_note n WHERE n.org_id = ${org} AND ${mine(sql`n.branch_id`)} AND n.note_date = ${day}) AS notes,
             (SELECT coalesce(sum(n.grand_total), 0) FROM sales.credit_note n WHERE n.org_id = ${org} AND ${mine(sql`n.branch_id`)} AND n.note_date = ${day}) AS returned`);
    const { rows: [before] } = await tx.execute<Row>(sql`
      SELECT count(*)::int AS bills, coalesce(sum(b.grand_total) FILTER (WHERE b.made_at <= now() - interval '7 days'), 0) AS amount
      FROM sales.bill b WHERE b.org_id = ${org} AND ${mine(sql`b.branch_id`)} AND b.bill_date = ${day}::date - 7`);
    const { rows: paid } = await tx.execute<Row>(sql`
      SELECT p.mode, sum(p.amount) AS amount FROM sales.bill b JOIN sales.bill_payment p ON p.org_id = b.org_id AND p.bill_id = b.id
      WHERE ${ofDay} GROUP BY 1 ORDER BY array_position(ARRAY['cash', 'upi', 'card', 'kadan'], p.mode)`);
    const { rows: top } = await tx.execute<Row>(sql`
      SELECT d.variant_id, p.name, p.name_ta, u.code AS unit, d.qty, d.amount FROM (
        SELECT variant_id, sum(qty) AS qty, sum(amount) AS amount FROM (
          SELECT l.variant_id, l.qty, l.line_total AS amount FROM sales.bill b JOIN sales.bill_line l ON l.org_id = b.org_id AND l.bill_id = b.id WHERE ${ofDay}
          UNION ALL
          SELECT l.variant_id, -c.qty, -c.line_total FROM sales.credit_note n JOIN sales.credit_line c ON c.org_id = n.org_id AND c.note_id = n.id JOIN sales.bill_line l ON l.org_id = c.org_id AND l.bill_id = c.bill_id AND l.line_no = c.line_no
          WHERE n.org_id = ${org} AND ${mine(sql`n.branch_id`)} AND n.note_date = ${day}
        ) x GROUP BY 1 HAVING sum(amount) > 0 ORDER BY 3 DESC, 1 LIMIT ${SHOWN}
      ) d JOIN catalogue.variant v ON v.id = d.variant_id JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id ORDER BY d.amount DESC, d.variant_id`);
    const { rows: silent } = await tx.execute<Row>(sql`
      SELECT t.code, t.last_sync_at FROM core.terminal t
      WHERE t.org_id = ${org} AND t.status = 'active' AND ${mine(sql`t.branch_id`)} AND (t.last_sync_at IS NULL OR t.last_sync_at < now() - interval '15 minutes') ORDER BY t.code`);
    return {
      bills: sum['bills'] as number,
      amount: Number(sum['amount']),
      returned: { notes: sum['notes'] as number, amount: Number(sum['returned']) },
      byMode: paid.map((p) => ({ mode: p['mode'] as PayMode, amount: Number(p['amount']) })),
      weekAgo: before['bills'] ? Number(before['amount']) : null,
      top: top.map((r) => ({ variantId: r['variant_id'] as string, name: r['name'] as string, nameTa: r['name_ta'] as string | null, unit: r['unit'] as string, qty: Number(r['qty']), amount: Number(r['amount']) })),
      silent: silent.map((t) => ({ code: t['code'] as string, lastHeardAt: t['last_sync_at'] ? new Date(t['last_sync_at'] as string).toISOString() : null })),
    };
  }

  /** Low as the stock list has it: what the branches hold together, against the item's level. */
  private async stock(tx: Tx, ctx: TenantContext, ids: Branches): Promise<NonNullable<Dashboard['stock']>> {
    const { rows } = await tx.execute<Row>(sql`
      WITH held AS (
        SELECT s.variant_id, sum(s.qty_on_hand) AS qty FROM inventory.stock_snapshot s JOIN inventory.location l ON l.id = s.location_id
        WHERE l.org_id = ${ctx.orgId} AND ${inBranches(ids)(sql`l.branch_id`)} GROUP BY 1
      ), item AS (
        SELECT v.id, p.name, p.name_ta, u.code AS unit, coalesce(h.qty, 0) AS qty, v.reorder_level AS level
        FROM catalogue.variant v JOIN catalogue.product p ON p.id = v.product_id JOIN catalogue.unit u ON u.id = p.base_unit_id LEFT JOIN held h ON h.variant_id = v.id
        WHERE v.org_id = ${ctx.orgId} AND v.deleted_at IS NULL AND p.deleted_at IS NULL
      )
      SELECT (SELECT count(*)::int FROM item WHERE qty <= level) AS low, (SELECT count(*)::int FROM item WHERE qty < 0) AS negative,
             (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (SELECT id AS "variantId", name, name_ta AS "nameTa", unit, qty AS "onHand", level AS "reorderLevel" FROM item WHERE qty <= level ORDER BY qty / nullif(level, 0) NULLS FIRST, qty, name, id LIMIT ${SHOWN}) x) AS items`);
    return { low: rows[0]['low'] as number, negative: rows[0]['negative'] as number, items: rows[0]['items'] as NonNullable<Dashboard['stock']>['items'] };
  }

  private async orders(tx: Tx, ctx: TenantContext): Promise<NonNullable<Dashboard['orders']>> {
    const { rows: [r] } = await tx.execute<Row>(sql`SELECT count(*) FILTER (WHERE status = 'new')::int AS waiting, count(*) FILTER (WHERE status <> 'new')::int AS taken FROM sites.shop_order WHERE org_id = ${ctx.orgId} AND closed_at IS NULL`);
    return { waiting: r['waiting'] as number, taken: r['taken'] as number };
  }

  private async kadan(tx: Tx, ctx: TenantContext): Promise<NonNullable<Dashboard['kadan']>> {
    const { rows: [r] } = await tx.execute<Row>(sql`SELECT count(*)::int AS customers, coalesce(sum(b), 0) AS amount FROM (SELECT sum(amount) AS b FROM crm.kadan_entry WHERE org_id = ${ctx.orgId} GROUP BY customer_id HAVING sum(amount) > 0) x`);
    return { customers: r['customers'] as number, amount: Number(r['amount']) };
  }
}
