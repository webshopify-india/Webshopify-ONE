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
import { creditOf, type CreditTotals } from '@webshopify-one/pos/credit';
import { cashOf, movedPaise, type ShiftReport } from '@webshopify-one/pos/shift';
import { KadanService } from './kadan.service';
import { addsUp, isBill, isCredit, isNewCustomer, isReceipt, isShift, isUlid, personOf, sequenceOf, shiftAddsUp, uuidOf, type SentBill, type SentCredit } from './bill-message';

/** Why a message was not taken. It is kept, and a person has to look at it. */
export type Refusal = 'SHAPE' | 'SUM' | 'NUMBER' | 'NUMBER_IN_USE' | 'ITEM' | 'BILL' | 'RETURNED';
class Refused extends Error {
  constructor(readonly reason: Refusal) {
    super(reason);
  }
}

/** What was sent, but for the characters the database has no place for: a zero, and half of a pair. */
const storable = (body: unknown) => JSON.stringify(body ?? {}).replace(/\\u0000|\\ud[89a-f][0-9a-f]{2}/gi, '');
const rupees = (paise: number) => (paise / 100).toFixed(2);
const ourOwn = (constraint: string | undefined): Refusal | null => (constraint === 'bill_number_uq' || constraint === 'bill_series_uq' || constraint === 'bill_pkey' || constraint === 'credit_number_uq' || constraint === 'credit_series_uq' ? 'NUMBER_IN_USE' : constraint === 'bill_is_whole' ? 'SUM' : null);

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
    private readonly kadan: KadanService,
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
        const what = m.type === 'BillCreated' && isBill(m.body) ? { bill: m.body, id: m.body.id, right: addsUp(m.body) } : m.type === 'ShiftClosed' && isShift(m.body) ? { shift: m.body, id: m.body.id, right: shiftAddsUp(m.body) } : m.type === 'CreditNoteCreated' && isCredit(m.body) ? { credit: m.body, id: m.body.id, right: true }
          : m.type === 'CustomerCreated' && isNewCustomer(m.body) ? { customer: m.body, id: m.body.id, right: true } : m.type === 'KadanReceived' && isReceipt(m.body) ? { receipt: m.body, id: m.body.id, right: true } : null;
        if (!what || m.key !== `${what.id}:${m.type}:1`) throw new Refused('SHAPE');
        if (!what.right) throw new Refused('SUM');
        // The second of two that came at the same moment waits here for the first, and then finds the key.
        const { rowCount } = await tx.execute(sql`INSERT INTO sales.counter_message (org_id, key, terminal_id, status) VALUES (${device.orgId}, ${m.key}, ${device.terminalId}, 'applied') ON CONFLICT DO NOTHING`);
        if (rowCount === 0) return (await this.known(tx, device, m.key)) as CounterAnswer;
        if (what.bill) await this.keep(tx, device, what.bill);
        else if (what.credit) await this.keepCredit(tx, device, what.credit);
        else if (what.customer) await this.kadan.add(tx, device, what.customer);
        else if (what.receipt) await this.kadan.receive(tx, device, what.receipt);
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

  private async placeOf(tx: Tx, device: DeviceContext, document: SentBill | SentCredit): Promise<number> {
    const [here] = await tx.select({ prefix: branch.invoicePrefix, code: terminal.code }).from(terminal).innerJoin(branch, eq(branch.id, terminal.branchId)).where(eq(terminal.id, device.terminalId));
    const sequence = here ? sequenceOf(document, here.prefix, here.code) : null;
    if (sequence === null) throw new Refused('NUMBER');
    return sequence;
  }

  private async keep(tx: Tx, device: DeviceContext, b: SentBill): Promise<void> {
    const sequence = await this.placeOf(tx, device, b);
    const ids = [...new Set(b.lines.map((l) => l.variantId))];
    const items = new Map(
      (await tx.select({ id: variant.id, type: product.type, unitId: product.baseUnitId }).from(variant).innerJoin(product, eq(product.id, variant.productId)).where(and(eq(variant.orgId, device.orgId), inArray(variant.id, ids)))).map((i) => [i.id, i]),
    );
    // An item is never deleted, only marked: one that is not there belongs to another shop, or to none.
    if (items.size !== ids.length) throw new Refused('ITEM');

    const id = uuidOf(b.id);
    if (b.customer) await this.kadan.ensure(tx, device, b.customer);
    const [by, approvedBy] = [personOf(b.by), personOf(b.approvedBy)];
    await tx.execute(sql`
      INSERT INTO sales.bill (org_id, id, branch_id, terminal_id, doc_type, number, financial_year, sequence, bill_date, taxable_value, cgst, sgst, igst, place_of_supply, cess, round_off, grand_total, shop, recipient, made_at, made_by, made_by_name, approved_by, approved_by_name, shift_id, customer_id)
      VALUES (${device.orgId}, ${id}, ${device.branchId}, ${device.terminalId}, ${b.type}, ${b.number}, ${financialYear(b.billDate)}, ${sequence}, ${b.billDate}, ${rupees(b.taxablePaise)}, ${rupees(b.cgstPaise)}, ${rupees(b.sgstPaise)}, ${rupees(b.igstPaise ?? 0)}, ${b.place?.stateCode ?? null}, ${rupees(b.cessPaise)},
              ${rupees(b.roundOffPaise)}, ${rupees(b.grandPaise)}, ${JSON.stringify(b.shop)}::jsonb, ${b.recipient && JSON.stringify(b.recipient)}::jsonb, ${b.createdAt},
              ${by?.id ?? null}, ${by?.name ?? null}, ${approvedBy?.id ?? null}, ${approvedBy?.name ?? null}, ${isUlid(b.shiftId) ? uuidOf(b.shiftId) : null}, ${b.customer?.id ?? null})`);
    const kadan = b.payments.reduce((n, p) => n + (p.mode === 'kadan' ? p.amountPaise : 0), 0);
    if (b.customer && kadan > 0) await this.kadan.enter(tx, device, { customerId: b.customer.id, type: 'sale', paise: kadan, date: b.billDate, ref: { type: 'bill', id }, by: b.by, approvedBy: b.approvedBy });
    // Both persons, where the owner looks for what was out of the ordinary (AC-POS-004).
    if (approvedBy) await this.audit.record(tx, device, { entity: 'bill', entityId: id, action: 'bill_approved', after: { number: b.number, by, approvedBy, kadan: rupees(kadan), discount: rupees(b.lines.reduce((n, l) => n + l.discountPaise, 0)) } });
    await tx.execute(sql`INSERT INTO sales.bill_line (org_id, bill_id, line_no, variant_id, name, name_ta, unit, hsn_code, qty, unit_price, mrp, discount, tax_rate_percent, cess_percent, taxable_value, cgst, sgst, igst, cess, line_total) VALUES ${sql.join(
      b.lines.map((l, i) => sql`(${device.orgId}, ${id}, ${i + 1}, ${l.variantId}, ${l.name}, ${l.nameTa}, ${l.unit}, ${l.hsnCode}, ${(l.qtyMilli / 1000).toFixed(3)}, ${rupees(l.pricePaise)}, ${l.mrpPaise === null ? null : rupees(l.mrpPaise)}, ${rupees(l.discountPaise)}, ${l.ratePercent}, ${l.cessPercent}, ${rupees(l.taxablePaise)}, ${rupees(l.cgstPaise)}, ${rupees(l.sgstPaise)}, ${rupees(l.igstPaise ?? 0)}, ${rupees(l.cessPaise)}, ${rupees(l.totalPaise)})`),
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

  /**
   * Goods that came back (ADR-034), of a bill of any counter of the shop (ADR-042); they go into the stock of the branch they
   * came back to. The bill is here before its credit note, as the counter sends in order. What is given
   * back is worked out again from the bill as it was kept and from what came back before; the counter's figures must be the same.
   */
  private async keepCredit(tx: Tx, device: DeviceContext, c: SentCredit): Promise<void> {
    const sequence = await this.placeOf(tx, device, c);
    const [id, billId] = [uuidOf(c.id), uuidOf(c.against.id)];
    // Two credit notes of one bill at the same moment: the second is worked out from what the first left.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`credit:${device.orgId}:${billId}`}, 0))`);
    const { rows: [bill] } = await tx.execute<{ number: string; day: string; grand: string; customer_id: string | null; place: string | null }>(sql`SELECT number, bill_date::text AS day, grand_total AS grand, customer_id, place_of_supply AS place FROM sales.bill WHERE org_id = ${device.orgId} AND id = ${billId}`);
    if (!bill || bill.number !== c.against.number || bill.day !== c.against.billDate || bill.place !== (c.place?.stateCode ?? null)) throw new Refused('BILL');
    // Onto an account only where the bill was on one.
    if (c.mode === 'kadan' && !bill.customer_id) throw new Refused('BILL');
    const { rows: sold } = await tx.execute<Record<string, string>>(sql`SELECT * FROM sales.bill_line WHERE org_id = ${device.orgId} AND bill_id = ${billId} ORDER BY line_no`);
    const { rows: before } = await tx.execute<{ line_no: number; qty: string }>(sql`SELECT line_no, qty FROM sales.credit_line WHERE org_id = ${device.orgId} AND bill_id = ${billId}`);
    const paise = (v: string) => Math.round(Number(v) * 100);
    const milli = (v: string) => Math.round(Number(v) * 1000);
    const lines = sold.map((l) => ({
      variantId: l['variant_id'], name: l['name'], nameTa: l['name_ta'], unit: l['unit'], hsnCode: l['hsn_code'], qtyMilli: milli(l['qty']), pricePaise: paise(l['unit_price']), mrpPaise: null, discountPaise: 0, ratePercent: Number(l['tax_rate_percent']), cessPercent: Number(l['cess_percent']),
      taxablePaise: paise(l['taxable_value']), cgstPaise: paise(l['cgst']), sgstPaise: paise(l['sgst']), igstPaise: paise(l['igst']), cessPaise: paise(l['cess']), totalPaise: paise(l['line_total']),
    }));
    const right = creditOf({ lines, grandPaise: paise(bill.grand) }, before.map((b) => ({ lineNo: b.line_no, qtyMilli: milli(b.qty) })), c.lines.map((l) => ({ lineNo: l.lineNo, qtyMilli: l.qtyMilli })));
    if (typeof right === 'string') throw new Refused('RETURNED');
    const amounts = (x: CreditTotals) => JSON.stringify([x.taxablePaise, x.cgstPaise, x.sgstPaise, x.igstPaise ?? 0, x.cessPaise, x.roundOffPaise, x.grandPaise, ...x.lines.map((l) => [l.lineNo, l.qtyMilli, l.taxablePaise, l.cgstPaise, l.sgstPaise, l.igstPaise ?? 0, l.cessPaise, l.totalPaise])]);
    if (amounts(right) !== amounts(c)) throw new Refused('SUM');

    const [by, approvedBy] = [personOf(c.by), personOf(c.approvedBy)];
    await tx.execute(sql`
      INSERT INTO sales.credit_note (org_id, id, bill_id, branch_id, terminal_id, number, financial_year, sequence, note_date, taxable_value, cgst, sgst, igst, place_of_supply, cess, round_off, grand_total, refund_mode, reason, restocked, shop, recipient, made_at, made_by_name, approved_by_name, shift_id)
      VALUES (${device.orgId}, ${id}, ${billId}, ${device.branchId}, ${device.terminalId}, ${c.number}, ${financialYear(c.billDate)}, ${sequence}, ${c.billDate}, ${rupees(c.taxablePaise)}, ${rupees(c.cgstPaise)}, ${rupees(c.sgstPaise)}, ${rupees(c.igstPaise ?? 0)}, ${c.place?.stateCode ?? null}, ${rupees(c.cessPaise)}, ${rupees(c.roundOffPaise)}, ${rupees(c.grandPaise)},
              ${c.mode}, ${c.reason}, ${c.restock}, ${JSON.stringify(c.shop)}::jsonb, ${c.recipient && JSON.stringify(c.recipient)}::jsonb, ${c.createdAt}, ${by?.name ?? null}, ${approvedBy?.name ?? null}, ${isUlid(c.shiftId) ? uuidOf(c.shiftId) : null})`);
    await tx.execute(sql`INSERT INTO sales.credit_line (org_id, note_id, bill_id, line_no, qty, taxable_value, cgst, sgst, igst, cess, line_total) VALUES ${sql.join(
      right.lines.map((l) => sql`(${device.orgId}, ${id}, ${billId}, ${l.lineNo}, ${(l.qtyMilli / 1000).toFixed(3)}, ${rupees(l.taxablePaise)}, ${rupees(l.cgstPaise)}, ${rupees(l.sgstPaise)}, ${rupees(l.igstPaise)}, ${rupees(l.cessPaise)}, ${rupees(l.totalPaise)})`),
      sql`, `,
    )}`);
    await this.audit.record(tx, device, { entity: 'credit_note', entityId: id, action: 'goods_returned', reason: c.reason, after: { number: c.number, bill: bill.number, amount: rupees(c.grandPaise), mode: c.mode, restocked: c.restock, by, approvedBy } });

    if (c.mode === 'kadan' && bill.customer_id) await this.kadan.enter(tx, device, { customerId: bill.customer_id, type: 'return', paise: -c.grandPaise, date: c.billDate, ref: { type: 'credit_note', id }, by: c.by, approvedBy: c.approvedBy });

    const came = new Map<string, number>();
    for (const l of right.lines) came.set(l.variantId, roundQty((came.get(l.variantId) ?? 0) + l.qtyMilli / 1000));
    await this.putBack(tx, device, id, billId, c.restock, came);
  }

  /** Into the batches the bill took them from, the one that expires last first, at the cost they went out with; what cannot be sold again goes out as wastage at once. */
  private async putBack(tx: Tx, device: DeviceContext, noteId: string, billId: string, restock: boolean, came: Map<string, number>): Promise<void> {
    const items = await tx.select({ id: variant.id, type: product.type, unitId: product.baseUnitId }).from(variant).innerJoin(product, eq(product.id, variant.productId)).where(and(eq(variant.orgId, device.orgId), inArray(variant.id, [...came.keys()])));
    const goods = items.filter((i) => i.type === 'goods').sort((a, b) => (a.id < b.id ? -1 : 1));
    if (goods.length === 0) return;
    const place = await this.inventory.defaultLocation(tx, device.orgId, device.branchId);
    await this.inventory.lockItems(tx, device.orgId, place.id, goods.map((i) => i.id));
    // What the bill took from each batch, less what came back into it.
    const { rows: from } = await tx.execute<{ variant_id: string; batch_id: string | null; left: string; cost: string | null }>(sql`
      SELECT m.variant_id, m.batch_id, -sum(m.qty_delta) AS left, max(m.cost_price) FILTER (WHERE m.ref_type = 'bill') AS cost FROM inventory.stock_movement m LEFT JOIN inventory.batch x ON x.id = m.batch_id
      WHERE m.org_id = ${device.orgId} AND ((m.ref_type = 'bill' AND m.ref_id = ${billId}) OR (m.ref_type = 'credit_note' AND m.reason = 'return' AND m.ref_id IN (SELECT n.id FROM sales.credit_note n WHERE n.org_id = ${device.orgId} AND n.bill_id = ${billId})))
      GROUP BY m.variant_id, m.batch_id, x.expiry_date HAVING -sum(m.qty_delta) > 0 ORDER BY x.expiry_date DESC NULLS FIRST, m.batch_id`);
    for (const { id: variantId, unitId } of goods) {
      let rest = came.get(variantId) as number;
      const parts: Array<{ batchId: string | null; qty: number; costPrice?: number | null }> = [];
      for (const f of from.filter((x) => x.variant_id === variantId)) {
        const qty = roundQty(Math.min(rest, Number(f.left)));
        if (qty > 0) parts.push({ batchId: f.batch_id, qty, costPrice: f.cost === null ? null : Number(f.cost) });
        rest = roundQty(rest - qty);
      }
      if (rest > 0) parts.push({ batchId: null, qty: rest });
      for (const p of parts) {
        const posting = { branchId: device.branchId, locationId: place.id, variantId, unitId, refType: 'credit_note', refId: noteId, batchId: p.batchId, costPrice: p.costPrice };
        await this.inventory.post(tx, device, { ...posting, delta: p.qty, reason: 'return' });
        if (!restock) await this.inventory.post(tx, device, { ...posting, delta: -p.qty, reason: 'wastage' });
      }
    }
  }

  /** A shift as the counter closed it. Its bills are not counted again here: one that was refused is told of elsewhere, and the page shows how many have arrived. */
  private async keepShift(tx: Tx, device: DeviceContext, s: ShiftReport): Promise<void> {
    const id = uuidOf(s.id);
    const [openedBy, closedBy] = [personOf(s.openedBy), personOf(s.closedBy)];
    await tx.execute(sql`
      INSERT INTO sales.shift (org_id, id, branch_id, terminal_id, opened_at, opened_by_name, closed_at, closed_by_name, bills, sales, by_mode, opening, cash_sales, moved, expected, counted, first_count, reason, returns, returns_total, cash_returns, received_total, cash_received)
      VALUES (${device.orgId}, ${id}, ${device.branchId}, ${device.terminalId}, ${s.openedAt}, ${openedBy?.name ?? null}, ${s.closedAt}, ${closedBy?.name ?? null}, ${s.bills}, ${rupees(s.salesPaise)},
              ${JSON.stringify(s.byMode.map((m) => ({ mode: m.mode, amount: m.amountPaise / 100, unverified: m.unverifiedPaise / 100 })))}::jsonb, ${rupees(s.openingPaise)}, ${rupees(cashOf(s.byMode))}, ${rupees(movedPaise(s.moves))}, ${rupees(s.expectedPaise)}, ${rupees(s.countedPaise)}, ${rupees(s.firstCountPaise)}, ${s.reason}, ${s.returns ?? 0}, ${rupees(s.returnsPaise ?? 0)}, ${rupees(s.cashReturnsPaise ?? 0)}, ${rupees(s.receivedPaise ?? 0)}, ${rupees(s.cashReceivedPaise ?? 0)})`);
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
