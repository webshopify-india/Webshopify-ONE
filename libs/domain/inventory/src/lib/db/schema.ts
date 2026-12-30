/**
 * PostgreSQL schema `inventory` (Database-Design §inventory): locations, the
 * append-only stock ledger and on-hand snapshots (migration 0006), batches
 * (0008) and on-hand by batch (0010), all with row-level security.
 */
import { sql } from 'drizzle-orm';
import { boolean, date, index, numeric, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { unit, variant } from '@webshopify-one/catalogue';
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
