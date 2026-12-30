/**
 * PostgreSQL schema `inventory` (Database-Design §inventory): locations, the
 * append-only stock ledger and on-hand snapshots (migration 0006), batches
 * (0008), on-hand by batch (0010), stock counts (0011) and transfers between
 * branches (0013), all with row-level security.
 */
import { sql } from 'drizzle-orm';
import { boolean, date, index, integer, numeric, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { category, unit, variant } from '@webshopify-one/catalogue';
import { branch, organisation, user } from '@webshopify-one/core';

export const inventory = pgSchema('inventory');

export const movementReasonEnum = inventory.enum('movement_reason', [
  'opening',
  'purchase',
  'sale',
  'return',
  'adjustment',
  'transfer_in',
  'transfer_out',
  'count',
  'wastage',
  'purchase_return',
]);

/** Where stock sits inside a branch; one default location per branch in R1. */
export const location = inventory.table(
  'location',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branch.id),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    type: text('type').notNull().default('floor'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('location_org_branch_name_uq').on(t.orgId, t.branchId, t.name)],
);

/** A lot of one item as it arrived: its number, dates, the MRP printed on it and what it cost (migration 0008). */
export const batch = inventory.table(
  'batch',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    batchNo: text('batch_no').notNull(),
    mfgDate: date('mfg_date'),
    expiryDate: date('expiry_date'),
    mrp: numeric('mrp', { precision: 12, scale: 2 }),
    costPrice: numeric('cost_price', { precision: 14, scale: 4 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('batch_org_variant_batch_no_uq').on(t.orgId, t.variantId, t.batchNo)],
);

/** Every stock change, with its reason and reference. The application may only insert. */
export const stockMovement = inventory.table(
  'stock_movement',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branch.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => location.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    batchId: uuid('batch_id').references(() => batch.id),
    qtyDelta: numeric('qty_delta', { precision: 14, scale: 3 }).notNull(),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => unit.id),
    reason: movementReasonEnum('reason').notNull(),
    refType: text('ref_type'),
    refId: uuid('ref_id'),
    note: text('note'),
    costPrice: numeric('cost_price', { precision: 14, scale: 4 }),
    terminalId: uuid('terminal_id'),
    createdBy: uuid('created_by').references(() => user.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('stock_movement_org_variant_time_idx').on(t.orgId, t.variantId, t.createdAt), index('stock_movement_org_location_variant_idx').on(t.orgId, t.locationId, t.variantId)],
);

/** On-hand per location and item; maintained in the movement's transaction in R1. */
export const stockSnapshot = inventory.table(
  'stock_snapshot',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => location.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    qtyOnHand: numeric('qty_on_hand', { precision: 14, scale: 3 }).notNull().default('0'),
    asOf: timestamp('as_of', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.locationId, t.variantId] })],
);

/**
 * On-hand per location and batch (migration 0010, ADR-017): the sum of the
 * ledger rows that name the batch, kept in the movement's transaction. It
 * divides the item's on-hand; what the item holds beyond its batches is stock
 * without a batch and is not stored.
 */
export const batchStock = inventory.table(
  'batch_stock',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => location.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batch.id),
    qtyOnHand: numeric('qty_on_hand', { precision: 14, scale: 3 }).notNull().default('0'),
    asOf: timestamp('as_of', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.locationId, t.batchId] }), index('batch_stock_org_variant_idx').on(t.orgId, t.variantId)],
);

/**
 * A stock count (migration 0011, ADR-018): a document that is open while
 * people write down what they find, and final once it is posted or cancelled.
 * One open count per branch.
 */
export const stockCount = inventory.table(
  'stock_count',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branch.id),
    locationId: uuid('location_id')
      .notNull()
      .references(() => location.id),
    countNo: integer('count_no').notNull(),
    name: text('name'),
    categoryId: uuid('category_id').references(() => category.id),
    status: text('status').notNull().default('open'),
    startedBy: uuid('started_by').references(() => user.id),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    closedBy: uuid('closed_by').references(() => user.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeReason: text('close_reason'),
  },
  (t) => [uniqueIndex('stock_count_org_id_count_no_key').on(t.orgId, t.countNo), index('stock_count_org_started_idx').on(t.orgId, t.startedAt)],
);

/**
 * One counted part of an item in a count: the item as a whole, one batch, or
 * its stock without a batch. `bookQty` is what the records said of that part
 * at the moment it was counted; the difference is fixed then.
 */
export const stockCountLine = inventory.table(
  'stock_count_line',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    countId: uuid('count_id')
      .notNull()
      .references(() => stockCount.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    part: text('part').notNull(),
    batchId: uuid('batch_id').references(() => batch.id),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => unit.id),
    countedQty: numeric('counted_qty', { precision: 14, scale: 3 }).notNull(),
    bookQty: numeric('book_qty', { precision: 14, scale: 3 }).notNull(),
    correctionsSeen: integer('corrections_seen').notNull().default(0),
    countedBy: uuid('counted_by').references(() => user.id),
    countedAt: timestamp('counted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('stock_count_line_part_uq').on(t.countId, t.variantId, t.part, t.batchId), index('stock_count_line_org_count_idx').on(t.orgId, t.countId)],
);

/**
 * Stock sent from one branch of the shop to another (ADR-020): `in_transit`
 * from the moment it is sent, then `received` or `cancelled`. Its number is
 * the delivery challan's: T, the source branch's prefix, the year, a sequence.
 */
export const transfer = inventory.table(
  'transfer',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    docNo: text('doc_no').notNull(),
    financialYear: text('financial_year').notNull(),
    sequence: integer('sequence').notNull(),
    fromBranchId: uuid('from_branch_id')
      .notNull()
      .references(() => branch.id),
    toBranchId: uuid('to_branch_id')
      .notNull()
      .references(() => branch.id),
    fromLocationId: uuid('from_location_id')
      .notNull()
      .references(() => location.id),
    toLocationId: uuid('to_location_id')
      .notNull()
      .references(() => location.id),
    status: text('status').notNull().default('in_transit'),
    note: text('note'),
    sentBy: uuid('sent_by').references(() => user.id),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    closedBy: uuid('closed_by').references(() => user.id),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeReason: text('close_reason'),
  },
  (t) => [
    uniqueIndex('transfer_doc_no_uq').on(t.orgId, t.docNo),
    uniqueIndex('transfer_series_uq').on(t.orgId, t.fromBranchId, t.financialYear, t.sequence),
    index('transfer_org_from_idx').on(t.orgId, t.fromBranchId, t.sentAt),
    index('transfer_org_to_idx').on(t.orgId, t.toBranchId, t.sentAt),
  ],
);

/** One part of an item on a transfer: what was sent, and, once it is received, what arrived. */
export const transferLine = inventory.table(
  'transfer_line',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => transfer.id),
    lineNo: integer('line_no').notNull(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    unitId: uuid('unit_id')
      .notNull()
      .references(() => unit.id),
    part: text('part').notNull(),
    batchId: uuid('batch_id').references(() => batch.id),
    qtySent: numeric('qty_sent', { precision: 14, scale: 3 }).notNull(),
    qtyReceived: numeric('qty_received', { precision: 14, scale: 3 }),
    costPrice: numeric('cost_price', { precision: 14, scale: 4 }),
  },
  (t) => [uniqueIndex('transfer_line_part_uq').on(t.transferId, t.variantId, t.part, t.batchId), uniqueIndex('transfer_line_no_uq').on(t.transferId, t.lineNo), index('transfer_line_org_transfer_idx').on(t.orgId, t.transferId)],
);
