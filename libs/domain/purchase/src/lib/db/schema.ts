/**
 * PostgreSQL schema `purchase` (Database-Design §purchase): suppliers, purchase
 * bills and their lines, goods receipts, returns, payments and the supplier
 * ledger. Created by infra/db/migrations/0008_purchases.sql with row-level
 * security. Bills, lines, receipts, returns, payments and ledger rows are
 * append-only for the application.
 */
import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, numeric, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { unit, variant } from '@webshopify-one/catalogue';
import { branch, gstSchemeEnum, organisation, user } from '@webshopify-one/core';
import { batch, location } from '@webshopify-one/inventory';

export const purchase = pgSchema('purchase');

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const org = () =>
  uuid('org_id')
    .notNull()
    .references(() => organisation.id);
const money = (name: string) => numeric(name, { precision: 14, scale: 2 });

export const supplier = purchase.table(
  'supplier',
  {
    id: id(),
    orgId: org(),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    phone: text('phone'),
    gstin: text('gstin'),
    gstScheme: gstSchemeEnum('gst_scheme').notNull().default('unregistered'),
    stateCode: text('state_code').notNull(),
    address: text('address'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(0),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('supplier_org_name_uq').on(t.orgId, sql`lower(${t.name})`)],
);

export const purchaseBill = purchase.table(
  'purchase_bill',
  {
    id: id(),
    orgId: org(),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branch.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => supplier.id),
    supplierInvoiceNo: text('supplier_invoice_no').notNull(),
    billDate: date('bill_date').notNull(),
    financialYear: text('financial_year').notNull(),
    taxTreatment: text('tax_treatment').notNull(),
    pricesIncludeTax: boolean('prices_include_tax').notNull().default(false),
    interState: boolean('inter_state').notNull().default(false),
    grossValue: money('gross_value').notNull(),
    discountTotal: money('discount_total').notNull().default('0'),
    taxableValue: money('taxable_value').notNull(),
    cgst: money('cgst').notNull().default('0'),
    sgst: money('sgst').notNull().default('0'),
    igst: money('igst').notNull().default('0'),
    cess: money('cess').notNull().default('0'),
    roundOff: numeric('round_off', { precision: 6, scale: 2 }).notNull().default('0'),
    grandTotal: money('grand_total').notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Set once, when a bill entered by mistake is cancelled; the only columns the application may write later. */
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => user.id),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('purchase_bill_org_date_idx').on(t.orgId, t.billDate, t.createdAt)],
);

export const purchaseLine = purchase.table('purchase_line', {
  id: id(),
  orgId: org(),
  billId: uuid('bill_id')
    .notNull()
    .references(() => purchaseBill.id),
  lineNo: integer('line_no').notNull(),
  variantId: uuid('variant_id')
    .notNull()
    .references(() => variant.id),
  batchId: uuid('batch_id').references(() => batch.id),
  description: text('description').notNull(),
  hsnCode: text('hsn_code'),
  qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
  unitId: uuid('unit_id')
    .notNull()
    .references(() => unit.id),
  unitCost: numeric('unit_cost', { precision: 14, scale: 4 }).notNull(),
  discount: money('discount').notNull().default('0'),
  taxableValue: money('taxable_value').notNull(),
  taxRatePercent: numeric('tax_rate_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  cessPercent: numeric('cess_percent', { precision: 5, scale: 2 }).notNull().default('0'),
  cgst: money('cgst').notNull().default('0'),
  sgst: money('sgst').notNull().default('0'),
  igst: money('igst').notNull().default('0'),
  cess: money('cess').notNull().default('0'),
  lineTotal: money('line_total').notNull(),
  stockUnitCost: numeric('stock_unit_cost', { precision: 14, scale: 4 }).notNull(),
  /** The item's cost price just before this line replaced it: cancelling the bill puts it back. */
  costPriceBefore: numeric('cost_price_before', { precision: 12, scale: 2 }),
});

export const goodsReceipt = purchase.table('goods_receipt', {
  id: id(),
  orgId: org(),
  billId: uuid('bill_id')
    .notNull()
    .references(() => purchaseBill.id),
  locationId: uuid('location_id')
    .notNull()
    .references(() => location.id),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  receivedBy: uuid('received_by').references(() => user.id),
});

export const purchaseReturn = purchase.table('purchase_return', {
  id: id(),
  orgId: org(),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branch.id),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => supplier.id),
  billId: uuid('bill_id')
    .notNull()
    .references(() => purchaseBill.id),
  returnDate: date('return_date').notNull(),
  reference: text('reference'),
  reason: text('reason'),
  taxableValue: money('taxable_value').notNull(),
  cgst: money('cgst').notNull().default('0'),
  sgst: money('sgst').notNull().default('0'),
  igst: money('igst').notNull().default('0'),
  cess: money('cess').notNull().default('0'),
  total: money('total').notNull(),
  createdBy: uuid('created_by').references(() => user.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const purchaseReturnLine = purchase.table('purchase_return_line', {
  id: id(),
  orgId: org(),
  returnId: uuid('return_id')
    .notNull()
    .references(() => purchaseReturn.id),
  billLineId: uuid('bill_line_id')
    .notNull()
    .references(() => purchaseLine.id),
  variantId: uuid('variant_id')
    .notNull()
    .references(() => variant.id),
  batchId: uuid('batch_id').references(() => batch.id),
  qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
  taxableValue: money('taxable_value').notNull(),
  cgst: money('cgst').notNull().default('0'),
  sgst: money('sgst').notNull().default('0'),
  igst: money('igst').notNull().default('0'),
  cess: money('cess').notNull().default('0'),
  lineTotal: money('line_total').notNull(),
});

export const supplierPayment = purchase.table('supplier_payment', {
  id: id(),
  orgId: org(),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => supplier.id),
  paidOn: date('paid_on').notNull(),
  amount: money('amount').notNull(),
  mode: text('mode').notNull(),
  reference: text('reference'),
  note: text('note'),
  billId: uuid('bill_id').references(() => purchaseBill.id),
  createdBy: uuid('created_by').references(() => user.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Where it was paid; null: nobody said, and it belongs to the whole shop (ADR-040). */
  branchId: uuid('branch_id').references(() => branch.id),
});

/** One row per event; the sum of a supplier's rows is what the shop owes them. */
export const supplierLedgerEntry = purchase.table(
  'supplier_ledger_entry',
  {
    id: id(),
    orgId: org(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => supplier.id),
    entryDate: date('entry_date').notNull(),
    type: text('type').notNull(),
    amount: money('amount').notNull(),
    refType: text('ref_type'),
    refId: uuid('ref_id'),
    note: text('note'),
    createdBy: uuid('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('supplier_ledger_org_supplier_idx').on(t.orgId, t.supplierId, t.entryDate, t.createdAt)],
);
