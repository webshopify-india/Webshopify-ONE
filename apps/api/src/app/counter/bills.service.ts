import { Inject, Injectable, Logger } from '@nestjs/common';
import { product, variant } from '@webshopify-one/catalogue';
import type { CounterAnswer, CounterMessage } from '@webshopify-one/contracts';
import { branch, terminal, withTenant, type DbHandle, type Tx } from '@webshopify-one/core';
import { batch, batchStock, planFefo, roundQty, withoutBatch } from '@webshopify-one/inventory';
import { financialYear } from '@webshopify-one/pos/bill';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { InventoryService } from '../inventory/inventory.service';
import { AuditService } from '../platform/audit.service';
import type { DeviceContext } from '../tenant/tenant-context';
import { cashOf, movedPaise, type ShiftReport } from '@webshopify-one/pos/shift';
import { addsUp, isBill, isShift, isUlid, personOf, sequenceOf, shiftAddsUp, uuidOf, type SentBill } from './bill-message';

/** Why a message was not taken. It is kept, and a person has to look at it. */
export type Refusal = 'SHAPE' | 'SUM' | 'NUMBER' | 'NUMBER_IN_USE' | 'ITEM';
class Refused extends Error {
  constructor(readonly reason: Refusal) {
    super(reason);
  }
}

/** What was sent, but for the characters the database has no place for: a zero, and half of a pair. */
const storable = (body: unknown) => JSON.stringify(body ?? {}).replace(/\\u0000|\\ud[89a-f][0-9a-f]{2}/gi, '');
const rupees = (paise: number) => (paise / 100).toFixed(2);
const ourOwn = (constraint: string | undefined): Refusal | null => (constraint === 'bill_number_uq' || constraint === 'bill_series_uq' || constraint === 'bill_pkey' ? 'NUMBER_IN_USE' : constraint === 'bill_is_whole' ? 'SUM' : null);

/**
 * Takes the bills of a counter (ADR-027). Each message has a transaction of its own: the key, the bill and the stock it
 * took go in together or not at all, so however often a message comes, the stock goes down once.
 */
@Injectable()
export class BillsService {
  private readonly log = new Logger(BillsService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly inventory: InventoryService,
    private readonly audit: AuditService,
  ) {}

  /** In the order sent. A message that fails for a reason of ours gets no answer, and the counter sends it again; the others go on. */
  async take(device: DeviceContext, messages: readonly CounterMessage[]): Promise<CounterAnswer[]> {
    const answers: CounterAnswer[] = [];
    for (const m of messages) {
      try {
        answers.push(await this.one(device, m));
      } catch (error) {
        this.log.error({ message: 'a message of a counter was not dealt with', key: m.key, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return answers;
  }

  private async one(device: DeviceContext, m: CounterMessage): Promise<CounterAnswer> {
    try {
      return await withTenant(this.handle.db, device, async (tx) => {
        const before = await this.known(tx, device, m.key);
        if (before) return before;
        const what = m.type === 'BillCreated' && isBill(m.body) ? { bill: m.body, id: m.body.id, right: addsUp(m.body) } : m.type === 'ShiftClosed' && isShift(m.body) ? { shift: m.body, id: m.body.id, right: shiftAddsUp(m.body) } : null;
        if (!what || m.key !== `${what.id}:${m.type}:1`) throw new Refused('SHAPE');
        if (!what.right) throw new Refused('SUM');
        // The second of two that came at the same moment waits here for the first, and then finds the key.
        const { rowCount } = await tx.execute(sql`INSERT INTO sales.counter_message (org_id, key, terminal_id, status) VALUES (${device.orgId}, ${m.key}, ${device.terminalId}, 'applied') ON CONFLICT DO NOTHING`);
        if (rowCount === 0) return (await this.known(tx, device, m.key)) as CounterAnswer;
        if (what.bill) await this.keep(tx, device, what.bill);
        else await this.keepShift(tx, device, what.shift);
        return { key: m.key, status: 'applied' };
      });
    } catch (error) {
      const cause = (error as { cause?: { constraint?: string } }).cause ?? (error as { constraint?: string });
      const reason = error instanceof Refused ? error.reason : ourOwn(cause.constraint);
      if (!reason) throw error;
      return this.refuse(device, m, reason);
    }
  }

  private async known(tx: Tx, device: DeviceContext, key: string): Promise<CounterAnswer | null> {
    const { rows: [row] } = await tx.execute<{ status: string; reason: string | null }>(sql`SELECT status, reason FROM sales.counter_message WHERE org_id = ${device.orgId} AND key = ${key}`);
    if (!row) return null;
    return row.status === 'refused' ? { key, status: 'refused', reason: row.reason ?? undefined } : { key, status: 'duplicate' };
  }

  private async refuse(device: DeviceContext, m: CounterMessage, reason: Refusal): Promise<CounterAnswer> {
    return withTenant(this.handle.db, device, async (tx) => {
      const { rowCount } = await tx.execute(sql`
        INSERT INTO sales.counter_message (org_id, key, terminal_id, status, reason, body)
        VALUES (${device.orgId}, ${m.key}, ${device.terminalId}, 'refused', ${reason}, ${storable(m.body)}::jsonb) ON CONFLICT DO NOTHING`);
      if (rowCount === 0) return (await this.known(tx, device, m.key)) as CounterAnswer;
      // Two counters running from one copied store show here first (Offline-Sync-Architecture §11, F9).
      await this.audit.record(tx, device, { entity: 'terminal', entityId: device.terminalId, action: 'message_refused', reason, after: { key: m.key } });
      this.log.warn({ message: 'a message of a counter was refused', key: m.key, reason });
      return { key: m.key, status: 'refused', reason };
    });
  }

  private async keep(tx: Tx, device: DeviceContext, b: SentBill): Promise<void> {
    const [here] = await tx.select({ prefix: branch.invoicePrefix, code: terminal.code }).from(terminal).innerJoin(branch, eq(branch.id, terminal.branchId)).where(eq(terminal.id, device.terminalId));
    const sequence = here ? sequenceOf(b, here.prefix, here.code) : null;
    if (sequence === null) throw new Refused('NUMBER');
    const ids = [...new Set(b.lines.map((l) => l.variantId))];
    const items = new Map(
      (await tx.select({ id: variant.id, type: product.type, unitId: product.baseUnitId }).from(variant).innerJoin(product, eq(product.id, variant.productId)).where(and(eq(variant.orgId, device.orgId), inArray(variant.id, ids)))).map((i) => [i.id, i]),
    );
    // An item is never deleted, only marked: one that is not there belongs to another shop, or to none.
    if (items.size !== ids.length) throw new Refused('ITEM');

    const id = uuidOf(b.id);
    const [by, approvedBy] = [personOf(b.by), personOf(b.approvedBy)];
    await tx.execute(sql`
      INSERT INTO sales.bill (org_id, id, branch_id, terminal_id, doc_type, number, financial_year, sequence, bill_date, taxable_value, cgst, sgst, cess, round_off, grand_total, shop, recipient, made_at, made_by, made_by_name, approved_by, approved_by_name, shift_id)
      VALUES (${device.orgId}, ${id}, ${device.branchId}, ${device.terminalId}, ${b.type}, ${b.number}, ${financialYear(b.billDate)}, ${sequence}, ${b.billDate}, ${rupees(b.taxablePaise)}, ${rupees(b.cgstPaise)}, ${rupees(b.sgstPaise)}, ${rupees(b.cessPaise)},
              ${rupees(b.roundOffPaise)}, ${rupees(b.grandPaise)}, ${JSON.stringify(b.shop)}::jsonb, ${b.recipient && JSON.stringify(b.recipient)}::jsonb, ${b.createdAt},
              ${by?.id ?? null}, ${by?.name ?? null}, ${approvedBy?.id ?? null}, ${approvedBy?.name ?? null}, ${isUlid(b.shiftId) ? uuidOf(b.shiftId) : null})`);
    // Both persons, where the owner looks for what was out of the ordinary (AC-POS-004).
    if (approvedBy) await this.audit.record(tx, device, { entity: 'bill', entityId: id, action: 'discount_approved', after: { number: b.number, by, approvedBy, discount: rupees(b.lines.reduce((n, l) => n + l.discountPaise, 0)) } });
    await tx.execute(sql`INSERT INTO sales.bill_line (org_id, bill_id, line_no, variant_id, name, name_ta, unit, hsn_code, qty, unit_price, mrp, discount, tax_rate_percent, cess_percent, taxable_value, cgst, sgst, cess, line_total) VALUES ${sql.join(
      b.lines.map((l, i) => sql`(${device.orgId}, ${id}, ${i + 1}, ${l.variantId}, ${l.name}, ${l.nameTa}, ${l.unit}, ${l.hsnCode}, ${(l.qtyMilli / 1000).toFixed(3)}, ${rupees(l.pricePaise)}, ${l.mrpPaise === null ? null : rupees(l.mrpPaise)}, ${rupees(l.discountPaise)}, ${l.ratePercent}, ${l.cessPercent}, ${rupees(l.taxablePaise)}, ${rupees(l.cgstPaise)}, ${rupees(l.sgstPaise)}, ${rupees(l.cessPaise)}, ${rupees(l.totalPaise)})`),
      sql`, `,
    )}`);
    if (b.payments.length > 0)
      await tx.execute(sql`INSERT INTO sales.bill_payment (org_id, bill_id, line_no, mode, amount, tendered, unverified) VALUES ${sql.join(
        b.payments.map((p, i) => sql`(${device.orgId}, ${id}, ${i + 1}, ${p.mode}, ${rupees(p.amountPaise)}, ${p.tenderedPaise === undefined ? null : rupees(p.tenderedPaise)}, ${p.unverified === true})`),
        sql`, `,
      )}`);

    // What the buyer carried out, by item. Services have no stock.
    const sold = new Map<string, number>();
    for (const l of b.lines) if (items.get(l.variantId)?.type === 'goods') sold.set(l.variantId, roundQty((sold.get(l.variantId) ?? 0) + l.qtyMilli / 1000));
    await this.takeStock(tx, device, id, b, sold, items);
  }

  /** A shift as the counter closed it. Its bills are not counted again here: one that was refused is told of elsewhere, and the page shows how many have arrived. */
  private async keepShift(tx: Tx, device: DeviceContext, s: ShiftReport): Promise<void> {
    const id = uuidOf(s.id);
    const [openedBy, closedBy] = [personOf(s.openedBy), personOf(s.closedBy)];
    await tx.execute(sql`
      INSERT INTO sales.shift (org_id, id, branch_id, terminal_id, opened_at, opened_by_name, closed_at, closed_by_name, bills, sales, by_mode, opening, cash_sales, moved, expected, counted, first_count, reason)
      VALUES (${device.orgId}, ${id}, ${device.branchId}, ${device.terminalId}, ${s.openedAt}, ${openedBy?.name ?? null}, ${s.closedAt}, ${closedBy?.name ?? null}, ${s.bills}, ${rupees(s.salesPaise)},
              ${JSON.stringify(s.byMode.map((m) => ({ mode: m.mode, amount: m.amountPaise / 100, unverified: m.unverifiedPaise / 100 })))}::jsonb, ${rupees(s.openingPaise)}, ${rupees(cashOf(s.byMode))}, ${rupees(movedPaise(s.moves))}, ${rupees(s.expectedPaise)}, ${rupees(s.countedPaise)}, ${rupees(s.firstCountPaise)}, ${s.reason})`);
    if (s.moves.length > 0)
      await tx.execute(sql`INSERT INTO sales.cash_move (org_id, shift_id, line_no, at, by_name, amount, reason) VALUES ${sql.join(
        s.moves.map((m, i) => sql`(${device.orgId}, ${id}, ${i + 1}, ${m.at}, ${personOf(m.by)?.name ?? null}, ${rupees(m.amountPaise)}, ${m.reason})`),
        sql`, `,
      )}`);
    if (s.countedPaise !== s.expectedPaise) await this.audit.record(tx, device, { entity: 'shift', entityId: id, action: 'cash_differs', reason: s.reason ?? undefined, after: { expected: rupees(s.expectedPaise), counted: rupees(s.countedPaise), firstCount: rupees(s.firstCountPaise), closedBy } });
  }

  /**
   * Lowers the stock, from the batch that expires first (ADR-017). It is not asked whether there is enough: the goods are
   * gone, and a figure below zero is what the shop has to see, also where it blocks entries that would lead there.
   */
  private async takeStock(tx: Tx, device: DeviceContext, billId: string, b: SentBill, sold: Map<string, number>, items: Map<string, { unitId: string }>): Promise<void> {
    if (sold.size === 0) return;
    const place = await this.inventory.defaultLocation(tx, device.orgId, device.branchId);
    const onHand = await this.inventory.lockItems(tx, device.orgId, place.id, [...sold.keys()]);
    const batches = await tx
      .select({ variantId: batchStock.variantId, batchId: batchStock.batchId, onHand: batchStock.qtyOnHand, expiryDate: batch.expiryDate, createdAt: batch.createdAt })
      .from(batchStock)
      .innerJoin(batch, eq(batch.id, batchStock.batchId))
      .where(and(eq(batchStock.orgId, device.orgId), eq(batchStock.locationId, place.id), inArray(batchStock.variantId, [...sold.keys()])));
    for (const [variantId, qty] of [...sold].sort(([x], [y]) => (x < y ? -1 : 1))) {
      const own = batches.filter((x) => x.variantId === variantId).map((x) => ({ ...x, onHand: Number(x.onHand) }));
      const plan = planFefo({ batches: own, withoutBatch: withoutBatch(onHand.get(variantId) ?? 0, own.map((x) => x.onHand)), qty, today: b.billDate });
      const rest = roundQty(plan.fromWithoutBatch + plan.short);
      for (const part of [...plan.take.map((t) => ({ batchId: t.batchId as string | null, qty: t.qty })), ...(rest > 0 ? [{ batchId: null, qty: rest }] : [])]) {
        await this.inventory.post(tx, device, { branchId: device.branchId, locationId: place.id, variantId, unitId: (items.get(variantId) as { unitId: string }).unitId, delta: -part.qty, reason: 'sale', refType: 'bill', refId: billId, batchId: part.batchId });
      }
    }
  }
}
