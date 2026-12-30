import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { product, taxClass, taxRate, unit, variant } from '@webshopify-one/catalogue';
import { branch, organisation, user, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { batch, formatQty, hasAtMostDecimals } from '@webshopify-one/inventory';
import {
  billTotals,
  defaultTaxTreatment,
  financialYear,
  goodsReceipt,
  ledgerAmount,
  planReturn,
  priceLine,
  purchaseBill,
  purchaseLine,
  purchaseReturn,
  purchaseReturnLine,
  stockUnitCost,
  supplier,
  supplierLedgerEntry,
  supplierPayment,
  type BillTotals,
  type GstScheme,
  type LineAmounts,
  type Returnable,
  type TaxTreatment,
} from '@webshopify-one/purchase';
import { rateOn, roundMoney, type TaxRateRow } from '@webshopify-one/tax';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { InventoryService } from '../inventory/inventory.service';
import { AuditService } from '../platform/audit.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PHONE = /^[0-9+ -]{6,20}$/;
const STATE_CODE = /^[0-9]{2}$/;
const SCHEMES: readonly GstScheme[] = ['regular', 'composition', 'unregistered'];
const PAYMENT_MODES = ['cash', 'upi', 'bank', 'cheque', 'other'] as const;
const VIEW = 'purchase.view';
const MANAGE_SUPPLIERS = 'purchase.supplier.manage';
const CREATE_BILL = 'purchase.bill.create';
const RECORD_PAYMENT = 'purchase.payment.record';
/** A correction on a supplier's account. No role holds it: owners only. */
const ADJUST_LEDGER = 'purchase.ledger.adjust';
const MAX_LINES = 200;

type FieldError = { field: string; message: string };
type Body = Record<string, unknown>;

export interface SupplierView {
  id: string;
  name: string;
  nameTa: string | null;
  phone: string | null;
  gstin: string | null;
  gstScheme: GstScheme;
  stateCode: string;
  address: string | null;
  paymentTermsDays: number;
  status: string;
  /** What the shop owes this supplier; negative when the supplier holds an advance. */
  dues: number;
}

export interface BillLineView extends LineAmounts {
  id: string | null;
  lineNo: number;
  variantId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  qty: number;
  qtyText: string;
  unitCost: number;
  taxRatePercent: number;
  cessPercent: number;
  stockUnitCost: number;
  batchNo: string | null;
  expiryDate: string | null;
  returnedQty: number;
  returnableQty: number;
}

export interface BillView extends BillTotals {
  id: string | null;
  branchId: string;
  supplier: { id: string; name: string; nameTa: string | null };
  supplierInvoiceNo: string;
  billDate: string;
  financialYear: string;
  taxTreatment: TaxTreatment;
  pricesIncludeTax: boolean;
  interState: boolean;
  note: string | null;
  createdAt: Date | null;
  createdBy: string | null;
  /** Set when the bill was entered by mistake and cancelled: it no longer counts, and nothing more can be done with it. */
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  lines: BillLineView[];
  returns: Array<{ id: string; returnDate: string; reference: string | null; reason: string | null; total: number; lines: Array<{ billLineId: string; qty: number; lineTotal: number }> }>;
  returnedTotal: number;
}

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
};
const present = (value: unknown): boolean => value !== undefined && value !== null && value !== '';
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
/** Today's date where the shops are. */
const todayInIndia = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const money = (n: number): string => n.toFixed(2);
const num = (v: string | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const invalid = (errors: FieldError[]) => new BadRequestException({ message: 'Validation failed', errors });
/** The unique index a write ran into, when that is why it failed. The database layer wraps the driver's error. */
const uniqueIndexHit = (error: unknown): string | null => {
  const cause = (error as { cause?: unknown } | null)?.cause ?? error;
  const e = cause as { code?: string; constraint?: string } | null;
  return e?.code === '23505' ? (e.constraint ?? '') : null;
};

/** A purchase as the service understands it after checking: everything needed to show it or to write it. */
interface Prepared {
  header: { branchId: string; supplierId: string; supplierInvoiceNo: string; billDate: string; note: string | null; taxTreatment: TaxTreatment; pricesIncludeTax: boolean; interState: boolean };
  supplier: typeof supplier.$inferSelect;
  shopScheme: GstScheme;
  lines: Array<{
    amounts: LineAmounts;
    view: BillLineView;
    unitId: string;
    hsnCode: string | null;
    trackBatches: boolean;
    mfgDate: string | null;
    mrp: number | null;
  }>;
  totals: BillTotals;
}

/**
 * Purchases (WSO-038, ADR-015): suppliers, purchase bills that are received
 * into stock as they are entered, returns against a bill, payments, and the
 * supplier ledger whose sum is what the shop owes.
 *
 * A bill, a return and a payment are final once written: the application has
 * no right to change or delete them in the database. A mistake is corrected
 * by a return, never by editing history.
 */
@Injectable()
export class PurchasesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
  ) {}

  // ---- suppliers -------------------------------------------------------------------

  async suppliers(ctx: TenantContext, query?: string): Promise<SupplierView[]> {
    await this.permissions.require(ctx, VIEW);
    const q = (query ?? '').trim().replace(/[%_]/g, '');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const rows = await tx
        .select({ s: supplier, dues: sql<string>`coalesce(sum(${supplierLedgerEntry.amount}), 0)` })
        .from(supplier)
        .leftJoin(supplierLedgerEntry, eq(supplierLedgerEntry.supplierId, supplier.id))
        .where(and(eq(supplier.orgId, ctx.orgId), q ? or(ilike(supplier.name, `%${q}%`), ilike(supplier.nameTa, `%${q}%`), ilike(supplier.phone, `%${q}%`), ilike(supplier.gstin, `${q}%`)) : undefined))
        .groupBy(supplier.id)
        .orderBy(asc(supplier.name));
      return rows.map(({ s, dues }) => this.supplierView(s, Number(dues)));
    });
  }

  async createSupplier(ctx: TenantContext, body: Body): Promise<SupplierView> {
    await this.permissions.require(ctx, MANAGE_SUPPLIERS);
    return this.sayingWhatClashed(() => this.createSupplierIn(ctx, body));
  }

  private createSupplierIn(ctx: TenantContext, body: Body): Promise<SupplierView> {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [org] = await tx.select({ stateCode: organisation.stateCode }).from(organisation).where(eq(organisation.id, ctx.orgId));
      const parsed = this.parseSupplier(body, { stateCode: org?.stateCode ?? '33' });
      const errors = [...parsed.errors];
      const opening = present(body['openingBalance']) ? Number(body['openingBalance']) : 0;
      if (!Number.isFinite(opening) || !hasAtMostDecimals(opening, 2) || Math.abs(opening) > 1e10) errors.push({ field: 'openingBalance', message: 'Rupees with at most two decimals' });
      if (!parsed.value.name) errors.push({ field: 'name', message: 'Required, up to 160 characters' });
      if (errors.length) throw invalid(errors);
      const v = parsed.value as Required<Pick<typeof parsed.value, 'name' | 'gstScheme' | 'stateCode' | 'paymentTermsDays'>> & typeof parsed.value;
      await this.assertSupplierFree(tx, ctx.orgId, v.name, v.gstin ?? null);
      const [row] = await tx
        .insert(supplier)
        .values({ orgId: ctx.orgId, name: v.name, nameTa: v.nameTa ?? null, phone: v.phone ?? null, gstin: v.gstin ?? null, gstScheme: v.gstScheme, stateCode: v.stateCode, address: v.address ?? null, paymentTermsDays: v.paymentTermsDays })
        .returning();
      if (opening !== 0) {
        await tx.insert(supplierLedgerEntry).values({ orgId: ctx.orgId, supplierId: row.id, entryDate: todayInIndia(), type: 'opening', amount: money(opening), createdBy: ctx.userId });
      }
      await this.audit.record(tx, ctx, { entity: 'supplier', entityId: row.id, action: 'create', after: { name: row.name, gstin: row.gstin, gstScheme: row.gstScheme, stateCode: row.stateCode, openingBalance: opening } });
      return this.supplierView(row, opening);
    });
  }

  async updateSupplier(ctx: TenantContext, id: string, body: Body): Promise<SupplierView> {
    await this.permissions.require(ctx, MANAGE_SUPPLIERS);
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Supplier not found', code: 'SUPPLIER_NOT_FOUND' });
    return this.sayingWhatClashed(() => this.updateSupplierIn(ctx, id, body));
  }

  private updateSupplierIn(ctx: TenantContext, id: string, body: Body): Promise<SupplierView> {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const before = await this.supplierIn(tx, ctx.orgId, id);
      const parsed = this.parseSupplier(body, { stateCode: before.stateCode, existing: before });
      const errors = [...parsed.errors];
      const status = body['status'];
      if (status !== undefined && status !== 'active' && status !== 'inactive') errors.push({ field: 'status', message: 'active or inactive' });
      if (errors.length) throw invalid(errors);
      const v = parsed.value;
      const name = v.name ?? before.name;
      const gstin = 'gstin' in body ? (v.gstin ?? null) : before.gstin;
      if (name.toLowerCase() !== before.name.toLowerCase() || gstin !== before.gstin) await this.assertSupplierFree(tx, ctx.orgId, name, gstin, id);
      const [row] = await tx
        .update(supplier)
        .set({
          name,
          nameTa: 'nameTa' in body ? (v.nameTa ?? null) : before.nameTa,
          phone: 'phone' in body ? (v.phone ?? null) : before.phone,
          gstin,
          gstScheme: v.gstScheme ?? before.gstScheme,
          stateCode: v.stateCode ?? before.stateCode,
          address: 'address' in body ? (v.address ?? null) : before.address,
          paymentTermsDays: v.paymentTermsDays ?? before.paymentTermsDays,
          status: (status as string | undefined) ?? before.status,
          updatedAt: new Date(),
        })
        .where(and(eq(supplier.id, id), eq(supplier.orgId, ctx.orgId)))
        .returning();
      const pick = (s: typeof supplier.$inferSelect) => ({ name: s.name, nameTa: s.nameTa, phone: s.phone, gstin: s.gstin, gstScheme: s.gstScheme, stateCode: s.stateCode, paymentTermsDays: s.paymentTermsDays, status: s.status });
      await this.audit.record(tx, ctx, { entity: 'supplier', entityId: id, action: 'update', before: pick(before), after: pick(row) });
      return this.supplierView(row, await this.duesIn(tx, id));
    });
  }

  /** A supplier's statement: every ledger row in order, with the balance after each. */
  async supplierLedger(ctx: TenantContext, id: string) {
    await this.permissions.require(ctx, VIEW);
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Supplier not found', code: 'SUPPLIER_NOT_FOUND' });
    return withTenant(this.handle.db, ctx, async (tx) => {
      const s = await this.supplierIn(tx, ctx.orgId, id);
      const rows = await tx.select().from(supplierLedgerEntry).where(and(eq(supplierLedgerEntry.orgId, ctx.orgId), eq(supplierLedgerEntry.supplierId, id))).orderBy(asc(supplierLedgerEntry.entryDate), asc(supplierLedgerEntry.createdAt));
      let balance = 0;
      const entries = rows.map((r) => {
        balance = roundMoney(balance + Number(r.amount));
        return { id: r.id, date: r.entryDate, type: r.type, amount: Number(r.amount), balance, refType: r.refType, refId: r.refId, note: r.note };
      });
      return { supplier: this.supplierView(s, balance), entries, dues: balance };
    });
  }

  /** Money paid to a supplier. It lowers what the shop owes; paying more than is owed leaves an advance. */
  async recordPayment(ctx: TenantContext, supplierId: string, body: Body) {
    await this.permissions.require(ctx, RECORD_PAYMENT);
    if (!UUID.test(supplierId)) throw new NotFoundException({ message: 'Supplier not found', code: 'SUPPLIER_NOT_FOUND' });
    const errors: FieldError[] = [];
    const paidOn = present(body['paidOn']) ? body['paidOn'] : todayInIndia();
    if (!isDate(paidOn) || paidOn > todayInIndia()) errors.push({ field: 'paidOn', message: 'A date, today or earlier' });
    const amount = Number(body['amount']);
    if (!Number.isFinite(amount) || amount <= 0 || !hasAtMostDecimals(amount, 2) || amount > 1e10) errors.push({ field: 'amount', message: 'Rupees, more than zero, at most two decimals' });
    const mode = body['mode'];
    if (!PAYMENT_MODES.includes(mode as (typeof PAYMENT_MODES)[number])) errors.push({ field: 'mode', message: `One of ${PAYMENT_MODES.join(', ')}` });
    const reference = present(body['reference']) ? text(body['reference'], 60) : null;
    if (reference === undefined) errors.push({ field: 'reference', message: 'Up to 60 characters' });
    const note = present(body['note']) ? text(body['note'], 300) : null;
    if (note === undefined) errors.push({ field: 'note', message: 'Up to 300 characters' });
    const billId = present(body['billId']) ? String(body['billId']) : null;
    if (billId && !UUID.test(billId)) errors.push({ field: 'billId', message: 'Bill id (UUID)' });
    if (errors.length) throw invalid(errors);

    return withTenant(this.handle.db, ctx, async (tx) => {
      const s = await this.supplierIn(tx, ctx.orgId, supplierId);
      if (billId) {
        const [b] = await tx.select({ id: purchaseBill.id }).from(purchaseBill).where(and(eq(purchaseBill.id, billId), eq(purchaseBill.orgId, ctx.orgId), eq(purchaseBill.supplierId, supplierId)));
        if (!b) throw invalid([{ field: 'billId', message: 'Not a bill of this supplier' }]);
      }
      const [payment] = await tx
        .insert(supplierPayment)
        .values({ orgId: ctx.orgId, supplierId, paidOn: paidOn as string, amount: money(amount), mode: mode as string, reference: reference ?? null, note: note ?? null, billId, createdBy: ctx.userId })
        .returning();
      await tx.insert(supplierLedgerEntry).values({
        orgId: ctx.orgId,
        supplierId,
        entryDate: paidOn as string,
        type: 'payment',
        amount: money(ledgerAmount('payment', amount)),
        refType: 'supplier_payment',
        refId: payment.id,
        note: reference ?? null,
        createdBy: ctx.userId,
      });
      await this.audit.record(tx, ctx, { entity: 'supplier_payment', entityId: payment.id, action: 'create', after: { supplier: s.name, paidOn, amount, mode, reference, billId } });
      return { paymentId: payment.id, supplierId, amount, dues: await this.duesIn(tx, supplierId) };
    });
  }

  /**
   * A correction on a supplier's account, by the owner: an opening balance or
   * a payment that was typed wrongly, a discount the supplier allowed
   * afterwards. Ledger rows are never edited, so the correction is a row of
   * its own that says why. A positive amount means the shop owes more.
   */
  async adjustLedger(ctx: TenantContext, supplierId: string, body: Body) {
    await this.permissions.require(ctx, ADJUST_LEDGER);
    if (!UUID.test(supplierId)) throw new NotFoundException({ message: 'Supplier not found', code: 'SUPPLIER_NOT_FOUND' });
    const errors: FieldError[] = [];
    const amount = Number(body['amount']);
    if (!present(body['amount']) || !Number.isFinite(amount) || amount === 0 || !hasAtMostDecimals(amount, 2) || Math.abs(amount) > 1e10) errors.push({ field: 'amount', message: 'Rupees, not zero, at most two decimals; a minus sign lowers what is owed' });
    const date = present(body['date']) ? body['date'] : todayInIndia();
    if (!isDate(date) || date > todayInIndia()) errors.push({ field: 'date', message: 'A date, today or earlier' });
    const note = text(body['note'], 300);
    if (!note || note.length < 3) errors.push({ field: 'note', message: 'Say why, in 3 to 300 characters' });
    if (errors.length) throw invalid(errors);

    return withTenant(this.handle.db, ctx, async (tx) => {
      const s = await this.supplierIn(tx, ctx.orgId, supplierId);
      const before = await this.duesIn(tx, supplierId);
      const [entry] = await tx
        .insert(supplierLedgerEntry)
        .values({ orgId: ctx.orgId, supplierId, entryDate: date as string, type: 'adjustment', amount: money(amount), note: note as string, createdBy: ctx.userId })
        .returning({ id: supplierLedgerEntry.id });
      const dues = await this.duesIn(tx, supplierId);
      await this.audit.record(tx, ctx, { entity: 'supplier_ledger_entry', entityId: entry.id, action: 'adjust', reason: note, before: { supplier: s.name, dues: roundMoney(before) }, after: { dues: roundMoney(dues), amount, date } });
      return { entryId: entry.id, supplierId, amount, dues: roundMoney(dues) };
    });
  }

  // ---- purchase bills ----------------------------------------------------------------

  async bills(ctx: TenantContext, filter: { supplierId?: string; from?: string; to?: string; limit?: number }) {
    await this.permissions.require(ctx, VIEW);
    const errors: FieldError[] = [];
    if (filter.supplierId && !UUID.test(filter.supplierId)) errors.push({ field: 'supplierId', message: 'Supplier id (UUID)' });
    if (filter.from && !isDate(filter.from)) errors.push({ field: 'from', message: 'YYYY-MM-DD' });
    if (filter.to && !isDate(filter.to)) errors.push({ field: 'to', message: 'YYYY-MM-DD' });
    if (errors.length) throw invalid(errors);
    const take = Math.min(Math.max(Number(filter.limit) || 100, 1), 500);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const rows = await tx
        .select({ b: purchaseBill, supplierName: supplier.name, supplierNameTa: supplier.nameTa })
        .from(purchaseBill)
        .innerJoin(supplier, eq(supplier.id, purchaseBill.supplierId))
        .where(
          and(
            eq(purchaseBill.orgId, ctx.orgId),
            filter.supplierId ? eq(purchaseBill.supplierId, filter.supplierId) : undefined,
            filter.from ? gte(purchaseBill.billDate, filter.from) : undefined,
            filter.to ? lte(purchaseBill.billDate, filter.to) : undefined,
          ),
        )
        .orderBy(desc(purchaseBill.billDate), desc(purchaseBill.createdAt))
        .limit(take);
      if (rows.length === 0) return [];
      const ids = rows.map((r) => r.b.id);
      const lineCounts = await tx.select({ billId: purchaseLine.billId, n: sql<number>`count(*)::int` }).from(purchaseLine).where(inArray(purchaseLine.billId, ids)).groupBy(purchaseLine.billId);
      const returned = await tx.select({ billId: purchaseReturn.billId, total: sql<string>`coalesce(sum(${purchaseReturn.total}), 0)` }).from(purchaseReturn).where(inArray(purchaseReturn.billId, ids)).groupBy(purchaseReturn.billId);
      return rows.map(({ b, supplierName, supplierNameTa }) => ({
        id: b.id,
        billDate: b.billDate,
        supplierId: b.supplierId,
        supplierName,
        supplierNameTa,
        supplierInvoiceNo: b.supplierInvoiceNo,
        grandTotal: Number(b.grandTotal),
        returnedTotal: Number(returned.find((r) => r.billId === b.id)?.total ?? 0),
        lineCount: lineCounts.find((c) => c.billId === b.id)?.n ?? 0,
        cancelledAt: b.cancelledAt,
      }));
    });
  }

  async bill(ctx: TenantContext, id: string): Promise<BillView> {
    await this.permissions.require(ctx, VIEW);
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Purchase bill not found', code: 'BILL_NOT_FOUND' });
    return withTenant(this.handle.db, ctx, (tx) => this.billIn(tx, ctx.orgId, id));
  }

  /** What a purchase would come to, without writing anything: the form shows this while the person types. */
  async previewBill(ctx: TenantContext, body: Body): Promise<BillView> {
    await this.permissions.require(ctx, CREATE_BILL);
    return withTenant(this.handle.db, ctx, async (tx) => this.asView(await this.prepare(tx, ctx, body, false)));
  }

  /**
   * Enter a supplier's bill and take its goods into stock, in one step and one
   * transaction (AC-PUR-001): the bill and its lines, the goods receipt, a
   * ledger row per line in the stock ledger, the batch, the item's cost price,
   * and the supplier's ledger.
   */
  async createBill(ctx: TenantContext, body: Body): Promise<BillView> {
    await this.permissions.require(ctx, CREATE_BILL);
    return this.sayingWhatClashed(() => this.createBillIn(ctx, body));
  }

  private createBillIn(ctx: TenantContext, body: Body): Promise<BillView> {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const p = await this.prepare(tx, ctx, body, true);
      const h = p.header;
      const fy = financialYear(h.billDate);
      // A cancelled bill does not count: its number can be entered again.
      const [twin] = await tx
        .select({ id: purchaseBill.id })
        .from(purchaseBill)
        .where(
          and(
            eq(purchaseBill.orgId, ctx.orgId),
            eq(purchaseBill.supplierId, h.supplierId),
            eq(purchaseBill.financialYear, fy),
            sql`lower(${purchaseBill.supplierInvoiceNo}) = ${h.supplierInvoiceNo.toLowerCase()}`,
            isNull(purchaseBill.cancelledAt),
          ),
        );
      if (twin) throw new ConflictException({ message: 'This bill of this supplier is already entered', code: 'DUPLICATE_BILL', billId: twin.id });

      const loc = await this.inventory.defaultLocation(tx, ctx.orgId, h.branchId);
      // The items' stock rows are taken in one fixed order before anything is written:
      // two bills with the same items wait for each other, whatever the order of their lines.
      const variantIds = [...new Set(p.lines.map((l) => l.view.variantId))];
      await this.inventory.lockItems(tx, ctx.orgId, loc.id, variantIds);
      const costs = await tx.select({ id: variant.id, costPrice: variant.costPrice }).from(variant).where(and(eq(variant.orgId, ctx.orgId), inArray(variant.id, variantIds)));
      const costNow = new Map(costs.map((c) => [c.id, c.costPrice]));
      const t = p.totals;
      const [bill] = await tx
        .insert(purchaseBill)
        .values({
          orgId: ctx.orgId,
          branchId: h.branchId,
          supplierId: h.supplierId,
          supplierInvoiceNo: h.supplierInvoiceNo,
          billDate: h.billDate,
          financialYear: fy,
          taxTreatment: h.taxTreatment,
          pricesIncludeTax: h.pricesIncludeTax,
          interState: h.interState,
          grossValue: money(t.grossValue),
          discountTotal: money(t.discountTotal),
          taxableValue: money(t.taxableValue),
          cgst: money(t.cgst),
          sgst: money(t.sgst),
          igst: money(t.igst),
          cess: money(t.cess),
          roundOff: money(t.roundOff),
          grandTotal: money(t.grandTotal),
          note: h.note,
          createdBy: ctx.userId,
        })
        .returning();
      await tx.insert(goodsReceipt).values({ orgId: ctx.orgId, billId: bill.id, locationId: loc.id, receivedBy: ctx.userId });

      for (const line of p.lines) {
        const v = line.view;
        const batchId = v.batchNo ? await this.batchFor(tx, ctx.orgId, v.variantId, { batchNo: v.batchNo, expiryDate: v.expiryDate, mfgDate: line.mfgDate, mrp: line.mrp, costPrice: v.stockUnitCost }, v.lineNo) : null;
        const [row] = await tx
          .insert(purchaseLine)
          .values({
            orgId: ctx.orgId,
            billId: bill.id,
            lineNo: v.lineNo,
            variantId: v.variantId,
            batchId,
            description: v.name,
            hsnCode: line.hsnCode,
            qty: v.qty.toFixed(3),
            unitId: line.unitId,
            unitCost: v.unitCost.toFixed(4),
            discount: money(v.discount),
            taxableValue: money(v.taxableValue),
            taxRatePercent: v.taxRatePercent.toFixed(2),
            cessPercent: v.cessPercent.toFixed(2),
            cgst: money(v.cgst),
            sgst: money(v.sgst),
            igst: money(v.igst),
            cess: money(v.cess),
            lineTotal: money(v.lineTotal),
            stockUnitCost: v.stockUnitCost.toFixed(4),
            costPriceBefore: costNow.get(v.variantId) ?? null,
          })
          .returning({ id: purchaseLine.id });
        await this.inventory.post(tx, ctx, { branchId: h.branchId, locationId: loc.id, variantId: v.variantId, unitId: line.unitId, delta: v.qty, reason: 'purchase', refType: 'purchase_line', refId: row.id, batchId, costPrice: v.stockUnitCost });
        // The item now costs what it was last bought for.
        await tx.update(variant).set({ costPrice: money(v.stockUnitCost), updatedAt: new Date() }).where(and(eq(variant.id, v.variantId), eq(variant.orgId, ctx.orgId)));
        costNow.set(v.variantId, money(v.stockUnitCost));
      }

      if (t.grandTotal > 0) {
        await tx.insert(supplierLedgerEntry).values({
          orgId: ctx.orgId,
          supplierId: h.supplierId,
          entryDate: h.billDate,
          type: 'bill',
          amount: money(ledgerAmount('bill', t.grandTotal)),
          refType: 'purchase_bill',
          refId: bill.id,
          note: h.supplierInvoiceNo,
          createdBy: ctx.userId,
        });
      }
      await this.audit.record(tx, ctx, {
        entity: 'purchase_bill',
        entityId: bill.id,
        action: 'receive',
        after: { supplier: p.supplier.name, supplierInvoiceNo: h.supplierInvoiceNo, billDate: h.billDate, taxTreatment: h.taxTreatment, grandTotal: t.grandTotal, lines: p.lines.length },
      });
      return this.billIn(tx, ctx.orgId, bill.id);
    });
  }

  /**
   * Send goods of a bill back to the supplier (AC-PUR-002): stock goes down
   * through the ledger, and the supplier's ledger gets a row that names the
   * return and so the bill. Amounts are the bill's own, in proportion.
   */
  async returnItems(ctx: TenantContext, billId: string, body: Body): Promise<BillView> {
    await this.permissions.require(ctx, CREATE_BILL);
    if (!UUID.test(billId)) throw new NotFoundException({ message: 'Purchase bill not found', code: 'BILL_NOT_FOUND' });
    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.lockBill(tx, ctx.orgId, billId);
      const before = await this.billIn(tx, ctx.orgId, billId);
      if (before.cancelledAt) throw new ConflictException({ message: 'This bill is cancelled', code: 'BILL_CANCELLED' });
      const errors: FieldError[] = [];
      const returnDate = present(body['returnDate']) ? body['returnDate'] : todayInIndia();
      if (!isDate(returnDate) || returnDate > todayInIndia() || returnDate < before.billDate) errors.push({ field: 'returnDate', message: 'A date from the bill date to today' });
      const reference = present(body['reference']) ? text(body['reference'], 40) : null;
      if (reference === undefined) errors.push({ field: 'reference', message: 'Up to 40 characters' });
      const reason = present(body['reason']) ? text(body['reason'], 300) : null;
      if (reason === undefined) errors.push({ field: 'reason', message: 'Up to 300 characters' });
      const raw = Array.isArray(body['lines']) ? (body['lines'] as Body[]) : [];
      if (raw.length === 0) errors.push({ field: 'lines', message: 'At least one line' });
      const seen = new Set<string>();
      const plan: Array<{ line: BillLineView; qty: number; amounts: ReturnType<typeof planReturn> }> = [];
      const gone = await this.returnedByLine(tx, billId);
      raw.forEach((r, i) => {
        const lineId = typeof r?.['lineId'] === 'string' ? r['lineId'] : '';
        const line = before.lines.find((l) => l.id === lineId);
        const qty = Number(r?.['qty']);
        if (!line) return void errors.push({ field: `lines.${i}.lineId`, message: 'Not a line of this bill' });
        if (seen.has(lineId)) return void errors.push({ field: `lines.${i}.lineId`, message: 'The same line twice' });
        seen.add(lineId);
        if (!Number.isFinite(qty) || qty <= 0 || !hasAtMostDecimals(qty, line.unit.decimals)) {
          return void errors.push({ field: `lines.${i}.qty`, message: line.unit.decimals === 0 ? 'A whole number, more than zero' : `More than zero, up to ${line.unit.decimals} decimals` });
        }
        const whole: Returnable = { qty: line.qty, taxableValue: line.taxableValue, cgst: line.cgst, sgst: line.sgst, igst: line.igst, cess: line.cess, lineTotal: line.lineTotal };
        const amounts = planReturn(whole, gone.get(lineId) ?? { qty: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, lineTotal: 0 }, qty);
        if ('error' in amounts) return void errors.push({ field: `lines.${i}.qty`, message: `At most ${formatQty(line.returnableQty, line.unit.decimals)} can be returned` });
        plan.push({ line, qty, amounts });
      });
      if (errors.length) throw invalid(errors);

      const locationId = await this.receivedAt(tx, ctx.orgId, billId, before.branchId);
      // Goods that are no longer on the shelf cannot be sent back when the shop blocks negative stock.
      await this.inventory.assertCanLeave(tx, ctx.orgId, locationId, plan.map(({ line, qty }) => ({ variantId: line.variantId, name: line.name, qty })));

      const sum = (pick: (a: Exclude<ReturnType<typeof planReturn>, { error: 'qty' }>) => number) => roundMoney(plan.reduce((total, x) => total + pick(x.amounts as Exclude<ReturnType<typeof planReturn>, { error: 'qty' }>), 0));
      const total = sum((a) => a.lineTotal);
      const [ret] = await tx
        .insert(purchaseReturn)
        .values({
          orgId: ctx.orgId,
          branchId: before.branchId,
          supplierId: before.supplier.id,
          billId,
          returnDate: returnDate as string,
          reference: reference ?? null,
          reason: reason ?? null,
          taxableValue: money(sum((a) => a.taxableValue)),
          cgst: money(sum((a) => a.cgst)),
          sgst: money(sum((a) => a.sgst)),
          igst: money(sum((a) => a.igst)),
          cess: money(sum((a) => a.cess)),
          total: money(total),
          createdBy: ctx.userId,
        })
        .returning();
      const lineRows = await tx.select({ id: purchaseLine.id, batchId: purchaseLine.batchId, unitId: purchaseLine.unitId }).from(purchaseLine).where(eq(purchaseLine.billId, billId));
      for (const { line, qty, amounts } of plan) {
        const a = amounts as Exclude<ReturnType<typeof planReturn>, { error: 'qty' }>;
        const stored = lineRows.find((l) => l.id === line.id) as (typeof lineRows)[number];
        const [row] = await tx
          .insert(purchaseReturnLine)
          .values({
            orgId: ctx.orgId,
            returnId: ret.id,
            billLineId: stored.id,
            variantId: line.variantId,
            batchId: stored.batchId,
            qty: qty.toFixed(3),
            taxableValue: money(a.taxableValue),
            cgst: money(a.cgst),
            sgst: money(a.sgst),
            igst: money(a.igst),
            cess: money(a.cess),
            lineTotal: money(a.lineTotal),
          })
          .returning({ id: purchaseReturnLine.id });
        await this.inventory.post(tx, ctx, {
          branchId: before.branchId,
          locationId,
          variantId: line.variantId,
          unitId: stored.unitId,
          delta: -qty,
          reason: 'purchase_return',
          refType: 'purchase_return_line',
          refId: row.id,
          batchId: stored.batchId,
          costPrice: line.stockUnitCost,
          note: reason ?? null,
        });
      }
      if (total > 0) {
        await tx.insert(supplierLedgerEntry).values({
          orgId: ctx.orgId,
          supplierId: before.supplier.id,
          entryDate: returnDate as string,
          type: 'return',
          amount: money(ledgerAmount('return', total)),
          refType: 'purchase_return',
          refId: ret.id,
          note: reference ?? before.supplierInvoiceNo,
          createdBy: ctx.userId,
        });
      }
      await this.audit.record(tx, ctx, {
        entity: 'purchase_return',
        entityId: ret.id,
        action: 'create',
        reason: reason ?? undefined,
        after: { billId, supplierInvoiceNo: before.supplierInvoiceNo, returnDate, total, lines: plan.map((x) => ({ lineNo: x.line.lineNo, qty: x.qty })) },
      });
      return this.billIn(tx, ctx.orgId, billId);
    });
  }

  /**
   * Cancel a bill that was entered by mistake (ADR-015). Nothing is erased:
   * the goods leave stock again through the ledger, the supplier's account
   * gets a row that takes the bill's whole total back, each item's cost price
   * returns to what it was, and the bill is marked cancelled for good. The
   * same bill number can then be entered again, correctly.
   */
  async cancelBill(ctx: TenantContext, billId: string, body: Body): Promise<BillView> {
    await this.permissions.require(ctx, CREATE_BILL);
    if (!UUID.test(billId)) throw new NotFoundException({ message: 'Purchase bill not found', code: 'BILL_NOT_FOUND' });
    const reason = text(body['reason'], 300);
    if (!reason || reason.length < 3) throw invalid([{ field: 'reason', message: 'Say why, in 3 to 300 characters' }]);

    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.lockBill(tx, ctx.orgId, billId);
      const before = await this.billIn(tx, ctx.orgId, billId);
      if (before.cancelledAt) throw new ConflictException({ message: 'This bill is already cancelled', code: 'BILL_CANCELLED' });
      // Goods that went back were real: such a bill is put right by further returns, not by cancelling it.
      if (before.returns.length > 0) throw new ConflictException({ message: 'Goods of this bill were returned, so it cannot be cancelled', code: 'BILL_HAS_RETURNS' });

      const locationId = await this.receivedAt(tx, ctx.orgId, billId, before.branchId);
      await this.inventory.assertCanLeave(tx, ctx.orgId, locationId, before.lines.map((l) => ({ variantId: l.variantId, name: l.name, qty: l.qty })));
      // Last line first, so that an item bought on two lines gets its cost price back step by step.
      const stored = await tx
        .select({ id: purchaseLine.id, batchId: purchaseLine.batchId, unitId: purchaseLine.unitId, costPriceBefore: purchaseLine.costPriceBefore })
        .from(purchaseLine)
        .where(eq(purchaseLine.billId, billId))
        .orderBy(desc(purchaseLine.lineNo));
      for (const row of stored) {
        const line = before.lines.find((l) => l.id === row.id) as BillLineView;
        // The same reason and the same line as the receipt, with the sign turned: purchases then add up to what was really bought.
        await this.inventory.post(tx, ctx, { branchId: before.branchId, locationId, variantId: line.variantId, unitId: row.unitId, delta: -line.qty, reason: 'purchase', refType: 'purchase_line', refId: row.id, batchId: row.batchId, costPrice: line.stockUnitCost, note: reason });
        // Only when this bill was the last to set it: a later purchase or a hand-typed cost stays.
        await tx
          .update(variant)
          .set({ costPrice: row.costPriceBefore, updatedAt: new Date() })
          .where(and(eq(variant.id, line.variantId), eq(variant.orgId, ctx.orgId), eq(variant.costPrice, money(line.stockUnitCost))));
      }
      if (before.grandTotal > 0) {
        await tx.insert(supplierLedgerEntry).values({
          orgId: ctx.orgId,
          supplierId: before.supplier.id,
          entryDate: todayInIndia(),
          type: 'cancellation',
          amount: money(ledgerAmount('cancellation', before.grandTotal)),
          refType: 'purchase_bill',
          refId: billId,
          note: before.supplierInvoiceNo,
          createdBy: ctx.userId,
        });
      }
      await tx.update(purchaseBill).set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: reason }).where(and(eq(purchaseBill.id, billId), eq(purchaseBill.orgId, ctx.orgId)));
      await this.audit.record(tx, ctx, {
        entity: 'purchase_bill',
        entityId: billId,
        action: 'cancel',
        reason,
        before: { supplier: before.supplier.name, supplierInvoiceNo: before.supplierInvoiceNo, billDate: before.billDate, grandTotal: before.grandTotal, lines: before.lines.length },
        after: { cancelled: true },
      });
      return this.billIn(tx, ctx.orgId, billId);
    });
  }

  // ---- helpers -----------------------------------------------------------------------

  /**
   * Two people saving the same thing at the same moment both pass the check
   * that looks first; the database's unique index then stops the second. This
   * turns that refusal into the answer the check would have given.
   */
  private async sayingWhatClashed<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const index = uniqueIndexHit(error);
      if (index === 'purchase_bill_supplier_invoice_uq') throw new ConflictException({ message: 'This bill of this supplier is already entered', code: 'DUPLICATE_BILL' });
      if (index === 'supplier_org_name_uq') throw new ConflictException({ message: 'A supplier with this name exists', code: 'SUPPLIER_EXISTS' });
      if (index === 'supplier_org_gstin_uq') throw new ConflictException({ message: 'A supplier with this GSTIN exists', code: 'GSTIN_EXISTS' });
      throw error;
    }
  }

  /** Holds the bill until the transaction ends: two returns, or a return and a cancellation, are never worked out from the same figures. */
  private async lockBill(tx: Tx, orgId: string, id: string): Promise<void> {
    const [row] = await tx.select({ id: purchaseBill.id }).from(purchaseBill).where(and(eq(purchaseBill.id, id), eq(purchaseBill.orgId, orgId))).for('update');
    if (!row) throw new NotFoundException({ message: 'Purchase bill not found', code: 'BILL_NOT_FOUND' });
  }

  /** Where the goods of a bill were taken into stock, and so where they leave from. */
  private async receivedAt(tx: Tx, orgId: string, billId: string, branchId: string): Promise<string> {
    const [receipt] = await tx.select({ locationId: goodsReceipt.locationId }).from(goodsReceipt).where(eq(goodsReceipt.billId, billId));
    return receipt?.locationId ?? (await this.inventory.defaultLocation(tx, orgId, branchId)).id;
  }

  private supplierView(s: typeof supplier.$inferSelect, dues: number): SupplierView {
    return { id: s.id, name: s.name, nameTa: s.nameTa, phone: s.phone, gstin: s.gstin, gstScheme: s.gstScheme, stateCode: s.stateCode, address: s.address, paymentTermsDays: s.paymentTermsDays, status: s.status, dues: roundMoney(dues) };
  }

  private async supplierIn(tx: Tx, orgId: string, id: string) {
    const [s] = await tx.select().from(supplier).where(and(eq(supplier.id, id), eq(supplier.orgId, orgId)));
    if (!s) throw new NotFoundException({ message: 'Supplier not found', code: 'SUPPLIER_NOT_FOUND' });
    return s;
  }

  private async duesIn(tx: Tx, supplierId: string): Promise<number> {
    const [row] = await tx.select({ dues: sql<string>`coalesce(sum(${supplierLedgerEntry.amount}), 0)` }).from(supplierLedgerEntry).where(eq(supplierLedgerEntry.supplierId, supplierId));
    return Number(row?.dues ?? 0);
  }

  private async assertSupplierFree(tx: Tx, orgId: string, name: string, gstin: string | null, exceptId?: string): Promise<void> {
    const rows = await tx
      .select({ id: supplier.id, name: supplier.name, gstin: supplier.gstin })
      .from(supplier)
      .where(and(eq(supplier.orgId, orgId), or(sql`lower(${supplier.name}) = ${name.toLowerCase()}`, gstin ? eq(supplier.gstin, gstin) : undefined)));
    const other = rows.filter((r) => r.id !== exceptId);
    if (other.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new ConflictException({ message: 'A supplier with this name exists', code: 'SUPPLIER_EXISTS' });
    if (gstin && other.some((r) => r.gstin === gstin)) throw new ConflictException({ message: 'A supplier with this GSTIN exists', code: 'GSTIN_EXISTS' });
  }

  /** Reads the fields of a supplier that are present in the body; a field left out is left alone. */
  private parseSupplier(body: Body, defaults: { stateCode: string; existing?: typeof supplier.$inferSelect }) {
    const errors: FieldError[] = [];
    const value: { name?: string; nameTa?: string; phone?: string; gstin?: string; gstScheme?: GstScheme; stateCode?: string; address?: string; paymentTermsDays?: number } = {};
    const optional = (field: 'nameTa' | 'address', max: number) => {
      if (!present(body[field])) return;
      const v = text(body[field], max);
      if (!v) errors.push({ field, message: `Up to ${max} characters` });
      else value[field] = v;
    };
    if (body['name'] !== undefined) {
      const name = text(body['name'], 160);
      if (!name) errors.push({ field: 'name', message: 'Required, up to 160 characters' });
      else value.name = name;
    }
    optional('nameTa', 160);
    optional('address', 400);
    if (present(body['phone'])) {
      const phone = String(body['phone']).trim();
      if (!PHONE.test(phone)) errors.push({ field: 'phone', message: 'Digits, 6 to 20 characters' });
      else value.phone = phone;
    }
    if (present(body['gstin'])) {
      const gstin = String(body['gstin']).trim().toUpperCase();
      if (!GSTIN.test(gstin)) errors.push({ field: 'gstin', message: 'Not a valid GSTIN' });
      else value.gstin = gstin;
    }
    const gstin = 'gstin' in body ? value.gstin : (defaults.existing?.gstin ?? undefined);
    if (present(body['gstScheme'])) {
      if (!SCHEMES.includes(body['gstScheme'] as GstScheme)) errors.push({ field: 'gstScheme', message: `One of ${SCHEMES.join(', ')}` });
      else value.gstScheme = body['gstScheme'] as GstScheme;
    } else if (!defaults.existing) {
      value.gstScheme = gstin ? 'regular' : 'unregistered';
    }
    const scheme = value.gstScheme ?? defaults.existing?.gstScheme ?? 'unregistered';
    if (scheme !== 'unregistered' && !gstin) errors.push({ field: 'gstin', message: 'Required for a registered or composition supplier' });
    if (present(body['stateCode'])) {
      const stateCode = String(body['stateCode']).trim();
      if (!STATE_CODE.test(stateCode)) errors.push({ field: 'stateCode', message: 'Two-digit GST State code' });
      else value.stateCode = stateCode;
    } else if (!defaults.existing) {
      value.stateCode = gstin ? gstin.slice(0, 2) : defaults.stateCode;
    } else if ('gstin' in body && gstin) {
      value.stateCode = gstin.slice(0, 2);
    }
    const stateCode = value.stateCode ?? defaults.existing?.stateCode ?? defaults.stateCode;
    if (gstin && GSTIN.test(gstin) && stateCode !== gstin.slice(0, 2)) errors.push({ field: 'stateCode', message: 'Must match the first two digits of the GSTIN' });
    if (present(body['paymentTermsDays'])) {
      const days = Number(body['paymentTermsDays']);
      if (!Number.isInteger(days) || days < 0 || days > 365) errors.push({ field: 'paymentTermsDays', message: 'Whole days, 0 to 365' });
      else value.paymentTermsDays = days;
    } else if (!defaults.existing) {
      value.paymentTermsDays = 0;
    }
    return { value, errors };
  }

  /** Checks a purchase and works out its amounts. `forSaving` also insists on what a saved bill needs. */
  private async prepare(tx: Tx, ctx: TenantContext, body: Body, forSaving: boolean): Promise<Prepared> {
    const errors: FieldError[] = [];
    const branchId = typeof body['branchId'] === 'string' ? body['branchId'] : '';
    const supplierId = typeof body['supplierId'] === 'string' ? body['supplierId'] : '';
    if (!UUID.test(branchId)) errors.push({ field: 'branchId', message: 'Branch id (UUID) is required' });
    if (!UUID.test(supplierId)) errors.push({ field: 'supplierId', message: 'Choose a supplier' });
    const supplierInvoiceNo = text(body['supplierInvoiceNo'], 40) ?? '';
    if (forSaving && !supplierInvoiceNo) errors.push({ field: 'supplierInvoiceNo', message: "The number on the supplier's bill, up to 40 characters" });
    const today = todayInIndia();
    const billDate = present(body['billDate']) ? body['billDate'] : today;
    if (!isDate(billDate) || billDate > today) errors.push({ field: 'billDate', message: 'A date, today or earlier' });
    const note = present(body['note']) ? text(body['note'], 300) : null;
    if (note === undefined) errors.push({ field: 'note', message: 'Up to 300 characters' });
    const roundOff = present(body['roundOff']) ? Number(body['roundOff']) : 0;
    if (!Number.isFinite(roundOff) || Math.abs(roundOff) > 1 || !hasAtMostDecimals(roundOff, 2)) errors.push({ field: 'roundOff', message: 'Between -1.00 and 1.00' });
    const pricesIncludeTax = body['pricesIncludeTax'] === true;
    const requested = body['taxTreatment'];
    if (requested !== undefined && requested !== 'gst' && requested !== 'none') errors.push({ field: 'taxTreatment', message: 'gst or none' });
    const rawLines = Array.isArray(body['lines']) ? (body['lines'] as Body[]) : [];
    if (rawLines.length === 0 && forSaving) errors.push({ field: 'lines', message: 'At least one item' });
    if (rawLines.length > MAX_LINES) errors.push({ field: 'lines', message: `At most ${MAX_LINES} items on one bill` });
    if (errors.some((e) => ['branchId', 'supplierId', 'billDate', 'lines'].includes(e.field))) throw invalid(errors);

    const [b] = await tx.select({ id: branch.id, stateCode: branch.stateCode }).from(branch).where(and(eq(branch.id, branchId), eq(branch.orgId, ctx.orgId)));
    if (!b) throw new NotFoundException({ message: 'Branch not found', code: 'BRANCH_NOT_FOUND' });
    const s = await this.supplierIn(tx, ctx.orgId, supplierId);
    if (forSaving && s.status !== 'active') errors.push({ field: 'supplierId', message: 'This supplier is inactive' });
    const [org] = await tx.select({ gstScheme: organisation.gstScheme }).from(organisation).where(eq(organisation.id, ctx.orgId));
    const shopScheme = (org?.gstScheme ?? 'unregistered') as GstScheme;

    const taxTreatment: TaxTreatment = (requested as TaxTreatment | undefined) ?? defaultTaxTreatment(s.gstScheme);
    if (taxTreatment === 'gst' && !s.gstin) errors.push({ field: 'taxTreatment', message: 'This supplier has no GSTIN, so the bill cannot carry GST' });
    const interState = taxTreatment === 'gst' && s.stateCode !== b.stateCode;
    const terms = { taxTreatment, pricesIncludeTax: taxTreatment === 'gst' && pricesIncludeTax, interState };

    const variantIds = [...new Set(rawLines.map((l) => (typeof l?.['variantId'] === 'string' ? l['variantId'] : '')).filter((id) => UUID.test(id)))];
    const items = variantIds.length
      ? await tx
          .select({ v: variant, p: product, u: unit, c: taxClass })
          .from(variant)
          .innerJoin(product, eq(product.id, variant.productId))
          .innerJoin(unit, eq(unit.id, product.baseUnitId))
          .innerJoin(taxClass, eq(taxClass.id, product.taxClassId))
          .where(and(eq(variant.orgId, ctx.orgId), inArray(variant.id, variantIds)))
      : [];
    const classIds = [...new Set(items.map((i) => i.c.id))];
    const rates = classIds.length ? await tx.select().from(taxRate).where(inArray(taxRate.taxClassId, classIds)) : [];
    const rateRows: TaxRateRow[] = rates.map((r) => ({
      taxClassCode: items.find((i) => i.c.id === r.taxClassId)?.c.code ?? '',
      ratePercent: Number(r.ratePercent),
      cessPercent: Number(r.cessPercent),
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
    }));

    const lines: Prepared['lines'] = [];
    rawLines.forEach((raw, i) => {
      const at = (field: string) => `lines.${i}.${field}`;
      const item = items.find((x) => x.v.id === raw?.['variantId']);
      if (!item || item.v.deletedAt || item.p.deletedAt) return void errors.push({ field: at('variantId'), message: 'Choose an item of this shop' });
      const qty = Number(raw['qty']);
      const unitCost = Number(raw['unitCost']);
      const discount = present(raw['discount']) ? Number(raw['discount']) : 0;
      if (!Number.isFinite(qty) || qty <= 0 || !hasAtMostDecimals(qty, item.u.decimals)) {
        return void errors.push({ field: at('qty'), message: item.u.decimals === 0 ? 'A whole number, more than zero' : `More than zero, up to ${item.u.decimals} decimals` });
      }
      if (!Number.isFinite(unitCost) || unitCost < 0 || !hasAtMostDecimals(unitCost, 4) || unitCost > 1e8) return void errors.push({ field: at('unitCost'), message: 'Rupees, zero or more, at most four decimals' });
      if (!Number.isFinite(discount) || discount < 0 || !hasAtMostDecimals(discount, 2)) return void errors.push({ field: at('discount'), message: 'Rupees, zero or more' });
      const rate = taxTreatment === 'gst' ? rateOn(rateRows, item.c.code, billDate as string) : undefined;
      if (taxTreatment === 'gst' && !rate) return void errors.push({ field: at('variantId'), message: `No GST rate is recorded for this item on ${billDate}` });
      const amounts = priceLine({ qty, unitCost, discount, ratePercent: rate?.ratePercent ?? 0, cessPercent: rate?.cessPercent ?? 0 }, terms);
      if ('error' in amounts) return void errors.push({ field: at(amounts.error), message: amounts.error === 'discount' ? 'The discount is more than the line' : 'Not a usable number' });

      const batchNo = present(raw['batchNo']) ? text(raw['batchNo'], 40) : null;
      if (batchNo === undefined) errors.push({ field: at('batchNo'), message: 'Up to 40 characters' });
      if (item.p.trackBatches && !batchNo && forSaving) errors.push({ field: at('batchNo'), message: 'This item is kept by batch: enter the batch number' });
      const expiryDate = present(raw['expiryDate']) ? raw['expiryDate'] : null;
      const mfgDate = present(raw['mfgDate']) ? raw['mfgDate'] : null;
      if (expiryDate !== null && !isDate(expiryDate)) errors.push({ field: at('expiryDate'), message: 'YYYY-MM-DD' });
      if (mfgDate !== null && !isDate(mfgDate)) errors.push({ field: at('mfgDate'), message: 'YYYY-MM-DD' });
      if (isDate(expiryDate) && isDate(mfgDate) && expiryDate < mfgDate) errors.push({ field: at('expiryDate'), message: 'Before the date of manufacture' });
      if ((expiryDate || mfgDate) && !batchNo) errors.push({ field: at('batchNo'), message: 'Dates belong to a batch: enter its number' });
      const mrp = present(raw['mrp']) ? Number(raw['mrp']) : null;
      if (mrp !== null && (!Number.isFinite(mrp) || mrp < 0 || !hasAtMostDecimals(mrp, 2))) errors.push({ field: at('mrp'), message: 'Rupees, zero or more' });

      lines.push({
        amounts,
        unitId: item.u.id,
        hsnCode: item.p.hsnCode,
        trackBatches: item.p.trackBatches,
        mfgDate: (mfgDate as string | null) ?? null,
        mrp,
        view: {
          ...amounts,
          id: null,
          lineNo: i + 1,
          variantId: item.v.id,
          name: item.p.name,
          nameTa: item.p.nameTa,
          sku: item.v.sku,
          unit: { code: item.u.code, name: item.u.name, nameTa: item.u.nameTa, decimals: item.u.decimals },
          qty,
          qtyText: formatQty(qty, item.u.decimals),
          unitCost,
          taxRatePercent: rate?.ratePercent ?? 0,
          cessPercent: rate?.cessPercent ?? 0,
          stockUnitCost: stockUnitCost(amounts, qty, shopScheme),
          batchNo: batchNo ?? null,
          expiryDate: (expiryDate as string | null) ?? null,
          returnedQty: 0,
          returnableQty: qty,
        },
      });
    });
    if (errors.length) throw invalid(errors);
    return {
      header: { branchId, supplierId, supplierInvoiceNo, billDate: billDate as string, note: note ?? null, taxTreatment, pricesIncludeTax: terms.pricesIncludeTax, interState },
      supplier: s,
      shopScheme,
      lines,
      totals: billTotals(lines.map((l) => l.amounts), roundOff),
    };
  }

  private asView(p: Prepared): BillView {
    return {
      ...p.totals,
      id: null,
      branchId: p.header.branchId,
      supplier: { id: p.supplier.id, name: p.supplier.name, nameTa: p.supplier.nameTa },
      supplierInvoiceNo: p.header.supplierInvoiceNo,
      billDate: p.header.billDate,
      financialYear: financialYear(p.header.billDate),
      taxTreatment: p.header.taxTreatment,
      pricesIncludeTax: p.header.pricesIncludeTax,
      interState: p.header.interState,
      note: p.header.note,
      createdAt: null,
      createdBy: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      lines: p.lines.map((l) => l.view),
      returns: [],
      returnedTotal: 0,
    };
  }

  /** The batch of an item with that number: found, or created as it arrives. Its dates never change once set. */
  private async batchFor(tx: Tx, orgId: string, variantId: string, b: { batchNo: string; expiryDate: string | null; mfgDate: string | null; mrp: number | null; costPrice: number }, lineNo: number): Promise<string> {
    const find = () => tx.select().from(batch).where(and(eq(batch.orgId, orgId), eq(batch.variantId, variantId), eq(batch.batchNo, b.batchNo)));
    let [existing] = await find();
    if (!existing) {
      const [created] = await tx
        .insert(batch)
        .values({ orgId, variantId, batchNo: b.batchNo, expiryDate: b.expiryDate, mfgDate: b.mfgDate, mrp: b.mrp === null ? null : money(b.mrp), costPrice: b.costPrice.toFixed(4) })
        .onConflictDoNothing()
        .returning({ id: batch.id });
      if (created) return created.id;
      // Another bill recorded this batch a moment ago: go on with theirs.
      [existing] = await find();
    }
    if ((b.expiryDate && existing.expiryDate && existing.expiryDate !== b.expiryDate) || (b.mfgDate && existing.mfgDate && existing.mfgDate !== b.mfgDate)) {
      throw new ConflictException({
        message: `Batch ${b.batchNo} of this item is already recorded with other dates`,
        code: 'BATCH_MISMATCH',
        field: `lines.${lineNo - 1}.expiryDate`,
        expiryDate: existing.expiryDate,
        mfgDate: existing.mfgDate,
      });
    }
    await tx
      .update(batch)
      .set({ expiryDate: existing.expiryDate ?? b.expiryDate, mfgDate: existing.mfgDate ?? b.mfgDate, mrp: b.mrp === null ? existing.mrp : money(b.mrp), costPrice: b.costPrice.toFixed(4) })
      .where(eq(batch.id, existing.id));
    return existing.id;
  }

  /** What has already gone back of each line of a bill. */
  private async returnedByLine(tx: Tx, billId: string): Promise<Map<string, Returnable>> {
    const rows = await tx
      .select({
        lineId: purchaseReturnLine.billLineId,
        qty: sql<string>`sum(${purchaseReturnLine.qty})`,
        taxableValue: sql<string>`sum(${purchaseReturnLine.taxableValue})`,
        cgst: sql<string>`sum(${purchaseReturnLine.cgst})`,
        sgst: sql<string>`sum(${purchaseReturnLine.sgst})`,
        igst: sql<string>`sum(${purchaseReturnLine.igst})`,
        cess: sql<string>`sum(${purchaseReturnLine.cess})`,
        lineTotal: sql<string>`sum(${purchaseReturnLine.lineTotal})`,
      })
      .from(purchaseReturnLine)
      .innerJoin(purchaseReturn, eq(purchaseReturn.id, purchaseReturnLine.returnId))
      .where(eq(purchaseReturn.billId, billId))
      .groupBy(purchaseReturnLine.billLineId);
    return new Map(rows.map((r) => [r.lineId, { qty: num(r.qty), taxableValue: num(r.taxableValue), cgst: num(r.cgst), sgst: num(r.sgst), igst: num(r.igst), cess: num(r.cess), lineTotal: num(r.lineTotal) }]));
  }

  private async billIn(tx: Tx, orgId: string, id: string): Promise<BillView> {
    const [row] = await tx
      .select({ b: purchaseBill, supplierName: supplier.name, supplierNameTa: supplier.nameTa, by: user.name })
      .from(purchaseBill)
      .innerJoin(supplier, eq(supplier.id, purchaseBill.supplierId))
      .leftJoin(user, eq(user.id, purchaseBill.createdBy))
      .where(and(eq(purchaseBill.id, id), eq(purchaseBill.orgId, orgId)));
    if (!row) throw new NotFoundException({ message: 'Purchase bill not found', code: 'BILL_NOT_FOUND' });
    const { b } = row;
    const lineRows = await tx
      .select({ l: purchaseLine, nameTa: product.nameTa, sku: variant.sku, u: unit, batchNo: batch.batchNo, expiryDate: batch.expiryDate })
      .from(purchaseLine)
      .innerJoin(variant, eq(variant.id, purchaseLine.variantId))
      .innerJoin(product, eq(product.id, variant.productId))
      .innerJoin(unit, eq(unit.id, purchaseLine.unitId))
      .leftJoin(batch, eq(batch.id, purchaseLine.batchId))
      .where(eq(purchaseLine.billId, id))
      .orderBy(asc(purchaseLine.lineNo));
    const gone = await this.returnedByLine(tx, id);
    const [canceller] = b.cancelledBy ? await tx.select({ name: user.name }).from(user).where(eq(user.id, b.cancelledBy)) : [];
    const returnRows = await tx.select().from(purchaseReturn).where(eq(purchaseReturn.billId, id)).orderBy(asc(purchaseReturn.returnDate), asc(purchaseReturn.createdAt));
    const returnLines = returnRows.length ? await tx.select().from(purchaseReturnLine).where(inArray(purchaseReturnLine.returnId, returnRows.map((r) => r.id))) : [];
    const lines: BillLineView[] = lineRows.map(({ l, nameTa, sku, u, batchNo, expiryDate }) => {
      const qty = Number(l.qty);
      const returnedQty = gone.get(l.id)?.qty ?? 0;
      const gross = roundMoney(qty * Number(l.unitCost));
      return {
        id: l.id,
        lineNo: l.lineNo,
        variantId: l.variantId,
        name: l.description,
        nameTa,
        sku,
        unit: { code: u.code, name: u.name, nameTa: u.nameTa, decimals: u.decimals },
        qty,
        qtyText: formatQty(qty, u.decimals),
        unitCost: Number(l.unitCost),
        gross,
        discount: Number(l.discount),
        taxableValue: Number(l.taxableValue),
        taxRatePercent: Number(l.taxRatePercent),
        cessPercent: Number(l.cessPercent),
        cgst: Number(l.cgst),
        sgst: Number(l.sgst),
        igst: Number(l.igst),
        cess: Number(l.cess),
        lineTotal: Number(l.lineTotal),
        stockUnitCost: Number(l.stockUnitCost),
        batchNo,
        expiryDate,
        returnedQty,
        returnableQty: b.cancelledAt ? 0 : Number((qty - returnedQty).toFixed(3)),
      };
    });
    return {
      id: b.id,
      branchId: b.branchId,
      supplier: { id: b.supplierId, name: row.supplierName, nameTa: row.supplierNameTa },
      supplierInvoiceNo: b.supplierInvoiceNo,
      billDate: b.billDate,
      financialYear: b.financialYear,
      taxTreatment: b.taxTreatment as TaxTreatment,
      pricesIncludeTax: b.pricesIncludeTax,
      interState: b.interState,
      grossValue: Number(b.grossValue),
      discountTotal: Number(b.discountTotal),
      taxableValue: Number(b.taxableValue),
      cgst: Number(b.cgst),
      sgst: Number(b.sgst),
      igst: Number(b.igst),
      cess: Number(b.cess),
      roundOff: Number(b.roundOff),
      grandTotal: Number(b.grandTotal),
      note: b.note,
      createdAt: b.createdAt,
      createdBy: row.by,
      cancelledAt: b.cancelledAt,
      cancelledBy: canceller?.name ?? null,
      cancelReason: b.cancelReason,
      lines,
      returns: returnRows.map((r) => ({
        id: r.id,
        returnDate: r.returnDate,
        reference: r.reference,
        reason: r.reason,
        total: Number(r.total),
        lines: returnLines.filter((l) => l.returnId === r.id).map((l) => ({ billLineId: l.billLineId, qty: Number(l.qty), lineTotal: Number(l.lineTotal) })),
      })),
      returnedTotal: roundMoney(returnRows.reduce((total, r) => total + Number(r.total), 0)),
    };
  }
}
