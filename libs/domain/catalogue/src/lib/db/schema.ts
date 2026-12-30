/**
 * PostgreSQL schemas `catalogue` and `tax` (Database-Design §catalogue, §tax).
 * Created by infra/db/migrations/0005_catalogue.sql together with row-level
 * security. Quantities are numeric(14,3); prices numeric(12,2) in rupees.
 *
 * Platform rows (units, tax classes and rates) have org_id NULL and are
 * maintained by migrations; an organisation may add its own rows alongside.
 */
import { sql } from 'drizzle-orm';
import { bigint, boolean, date, index, integer, jsonb, numeric, pgSchema, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { organisation } from '@webshopify-one/core';

export const catalogue = pgSchema('catalogue');
export const tax = pgSchema('tax');

export const productTypeEnum = catalogue.enum('product_type', ['goods', 'service']);
export const barcodeKindEnum = catalogue.enum('barcode_kind', ['ean', 'upc', 'internal', 'weight_embedded']);

const id = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const deletedAt = () => timestamp('deleted_at', { withTimezone: true });

// ---- tax (platform schedule with organisation overrides) --------------------

/** A tax class names a rate history: GST5, GST18, GST40, NIL, EXEMPT… Organisation rows (org_id set) add local classes. */
export const taxClass = tax.table(
  'tax_class',
  {
    id: id(),
    orgId: uuid('org_id').references(() => organisation.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    createdAt: createdAt(),
  },
  (t) => [unique('tax_class_org_code_uq').on(t.orgId, t.code).nullsNotDistinct()],
);

/** Rate versions of a class with inclusive effective dates; `source` cites the notification or the verification row (RC-032). */
export const taxRate = tax.table(
  'tax_rate',
  {
    id: id(),
    taxClassId: uuid('tax_class_id')
      .notNull()
      .references(() => taxClass.id),
    ratePercent: numeric('rate_percent', { precision: 5, scale: 2 }).notNull(),
    cessPercent: numeric('cess_percent', { precision: 5, scale: 2 }).notNull().default('0'),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    source: text('source'),
    createdAt: createdAt(),
  },
  (t) => [index('tax_rate_class_from_idx').on(t.taxClassId, t.effectiveFrom)],
);

// ---- catalogue -------------------------------------------------------------

/** Units of measure: platform set (PCS, KG, G, L, ML…) plus organisation additions; decimals bound the quantity precision. */
export const unit = catalogue.table(
  'unit',
  {
    id: id(),
    orgId: uuid('org_id').references(() => organisation.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    decimals: integer('decimals').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [unique('unit_org_code_uq').on(t.orgId, t.code).nullsNotDistinct()],
);

/** 1 from_unit = factor to_unit (1 KG = 1000 G). */
export const unitConversion = catalogue.table(
  'unit_conversion',
  {
    id: id(),
    orgId: uuid('org_id').references(() => organisation.id),
    fromUnitId: uuid('from_unit_id')
      .notNull()
      .references(() => unit.id),
    toUnitId: uuid('to_unit_id')
      .notNull()
      .references(() => unit.id),
    factor: numeric('factor', { precision: 18, scale: 6 }).notNull(),
  },
  (t) => [uniqueIndex('unit_conversion_uq').on(t.fromUnitId, t.toUnitId)],
);

export const category = catalogue.table(
  'category',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    parentId: uuid('parent_id'),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    sort: integer('sort').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('category_org_name_uq').on(t.orgId, t.name)],
);

/** What the shop sells, in both languages; the sellable unit of sale is the variant. */
export const product = catalogue.table(
  'product',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    categoryId: uuid('category_id').references(() => category.id),
    name: text('name').notNull(),
    nameTa: text('name_ta'),
    description: text('description'),
    type: productTypeEnum('type').notNull().default('goods'),
    taxClassId: uuid('tax_class_id')
      .notNull()
      .references(() => taxClass.id),
    hsnCode: text('hsn_code'),
    baseUnitId: uuid('base_unit_id')
      .notNull()
      .references(() => unit.id),
    isLoose: boolean('is_loose').notNull().default(false),
    trackBatches: boolean('track_batches').notNull().default(false),
    trackSerials: boolean('track_serials').notNull().default(false),
    onlineVisible: boolean('online_visible').notNull().default(false),
    images: jsonb('images').notNull().default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [index('product_org_name_idx').on(t.orgId, t.name)],
);

/** The sellable item: SKU, prices and attributes (size, colour). Every product has at least one variant. */
export const variant = catalogue.table(
  'variant',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id),
    sku: text('sku').notNull(),
    attributes: jsonb('attributes').notNull().default(sql`'{}'::jsonb`),
    mrp: numeric('mrp', { precision: 12, scale: 2 }),
    sellingPrice: numeric('selling_price', { precision: 12, scale: 2 }).notNull(),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 }),
    unitId: uuid('unit_id').references(() => unit.id),
    reorderLevel: numeric('reorder_level', { precision: 14, scale: 3 }),
    /** What stands for the item inside a barcode that carries a weight or a price (a scale's PLU); unique in the shop. */
    scaleCode: integer('scale_code'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex('variant_org_sku_uq').on(t.orgId, t.sku).where(sql`${t.deletedAt} IS NULL`), index('variant_org_product_idx').on(t.orgId, t.productId)],
);

/**
 * The shop's own barcodes: the prefix of the numbers it gives its items with the
 * next running number, and the layout of barcodes that carry a weight or a
 * price. One row a shop, made the first time it is needed (migration 0014).
 */
export const barcodeScheme = catalogue.table('barcode_scheme', {
  orgId: uuid('org_id')
    .primaryKey()
    .references(() => organisation.id),
  itemPrefix: text('item_prefix').notNull().default('04'),
  nextItemNumber: bigint('next_item_number', { mode: 'number' }).notNull().default(1),
  weighedPrefix: text('weighed_prefix'),
  weighedItemDigits: smallint('weighed_item_digits').notNull().default(5),
  weighedVerifier: boolean('weighed_verifier').notNull().default(false),
  weighedValue: text('weighed_value').notNull().default('weight'),
  weighedDecimals: smallint('weighed_decimals').notNull().default(3),
  updatedBy: uuid('updated_by'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const barcode = catalogue.table(
  'barcode',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organisation.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => variant.id),
    code: text('code').notNull(),
    kind: barcodeKindEnum('kind').notNull().default('ean'),
    isPrimary: boolean('is_primary').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('barcode_org_code_uq').on(t.orgId, t.code)],
);
