import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  DEFAULT_SCHEME,
  barcode,
  barcodeScheme,
  category,
  isValidEan13,
  aboveMrp,
  parseImportRows,
  product,
  readScan,
  taxClass,
  taxRate,
  unit,
  variant,
  type BarcodeScheme,
  type ImportContext,
  type ImportRow,
  type ImportRowError,
} from '@webshopify-one/catalogue';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { rateOn, type TaxRateRow } from '@webshopify-one/tax';
import { and, asc, eq, exists, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { randomInt } from 'node:crypto';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService, type AuditEntry } from '../platform/audit.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGE = 'catalogue.product.manage';
const IMPORT_BATCH_LIMIT = 2000;

export interface ProductView {
  id: string;
  name: string;
  nameTa: string | null;
  description: string | null;
  type: string;
  categoryId: string | null;
  categoryName: string | null;
  hsnCode: string | null;
  isLoose: boolean;
  /** Kept by batch: every purchase and every stock entry of this item names its batch. */
  trackBatches: boolean;
  unit: { id: string; code: string; name: string; nameTa: string | null; decimals: number };
  taxClass: { id: string; code: string; name: string; nameTa: string | null; ratePercent: number | null };
  variant: { id: string; sku: string; mrp: number | null; sellingPrice: number; costPrice: number | null; reorderLevel: number | null; /** The item's number inside a barcode that carries a weight or a price. */ scaleCode: number | null };
  barcodes: string[];
  updatedAt: Date;
}

export interface ImportReport {
  mode: 'validate' | 'commit';
  total: number;
  valid: number;
  errors: ImportRowError[];
  created: number;
  updated: number;
}

/** An item while a file is gone through: as the database has it, then as the rows leave it. */
interface ImportItem {
  productId: string;
  variantId: string;
  isNew: boolean;
  sku: string;
  name: string;
  nameTa: string | null;
  categoryId: string | null;
  hsnCode: string | null;
  taxClassId: string;
  unitId: string;
  isLoose: boolean;
  trackBatches: boolean;
  mrp: number | null;
  sellingPrice: number;
  costPrice: number | null;
  reorderLevel: number | null;
  barcodes: Set<string>;
}
type KnownItem = Omit<ImportItem, 'isNew' | 'mrp' | 'sellingPrice' | 'costPrice' | 'reorderLevel' | 'barcodes'> & { mrp: string | null; sellingPrice: string; costPrice: string | null; reorderLevel: string | null; barcodes: string[] };

const num = (v: string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const money = (v: number | undefined): string | null => (v === undefined ? null : v.toFixed(2));
const qty = (v: number | undefined): string | null => (v === undefined ? null : v.toFixed(3));
const today = () => new Date().toISOString().slice(0, 10);

@Injectable()
export class CatalogueService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
  ) {}

  // ---- reference data ---------------------------------------------------------

  /** Platform units plus the organisation's own. */
  units(ctx: TenantContext) {
    return withTenant(this.handle.db, ctx, (tx) => tx.select().from(unit).orderBy(asc(unit.code)));
  }

  /** Tax classes with their rate history and the rate in force today. */
  async taxClasses(ctx: TenantContext) {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const classes = await tx.select().from(taxClass).orderBy(asc(taxClass.code));
      const rates = await tx.select().from(taxRate);
      const rows = this.rateRows(classes, rates);
      const day = today();
      return classes.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        nameTa: c.nameTa,
        platform: c.orgId === null,
        ratePercent: rateOn(rows, c.code, day)?.ratePercent ?? null,
        rates: rates
          .filter((r) => r.taxClassId === c.id)
          .map((r) => ({ ratePercent: Number(r.ratePercent), cessPercent: Number(r.cessPercent), effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo, source: r.source })),
      }));
    });
  }

  categories(ctx: TenantContext) {
    return withTenant(this.handle.db, ctx, (tx) =>
      tx.select().from(category).where(and(eq(category.orgId, ctx.orgId), isNull(category.deletedAt))).orderBy(asc(category.sort), asc(category.name)),
    );
  }

  async createCategory(ctx: TenantContext, body: Record<string, unknown>) {
    await this.permissions.require(ctx, MANAGE);
    const name = typeof body['name'] === 'string' ? body['name'].trim() : '';
    const nameTa = typeof body['nameTa'] === 'string' && body['nameTa'].trim() ? body['nameTa'].trim() : undefined;
    if (!name || name.length > 80) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'name', message: 'Required, up to 80 characters' }] });
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [existing] = await tx.select().from(category).where(and(eq(category.orgId, ctx.orgId), eq(category.name, name)));
      if (existing) throw new ConflictException({ message: 'Category exists', code: 'ALREADY_EXISTS' });
      const [row] = await tx.insert(category).values({ orgId: ctx.orgId, name, nameTa }).returning();
      await this.audit.record(tx, ctx, { entity: 'category', entityId: row.id, action: 'create', after: { name, nameTa } });
      return row;
    });
  }

  // ---- products -------------------------------------------------------------------

  /**
   * Search by name in either language, SKU prefix or exact barcode; empty query
   * lists by name. One of the shop's barcodes that carry a weight or a price
   * finds the item it was printed for.
   */
  async searchProducts(ctx: TenantContext, query: string | undefined, limit = 50): Promise<ProductView[]> {
    const typed = (query ?? '').trim();
    const q = typed.replace(/[%_]/g, '');
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return withTenant(this.handle.db, ctx, async (tx) => {
      let weighed: SQL | undefined;
      if (/^\d{13}$/.test(q)) {
        const reading = readScan(await this.schemeIn(tx, ctx.orgId), q);
        if (reading.kind === 'weighed') weighed = eq(variant.scaleCode, reading.scaleCode);
      } else if (typed.startsWith('W1*')) {
        // The QR code of one of the shop's labels: the item it names, by barcode or by SKU.
        const reading = readScan(await this.schemeIn(tx, ctx.orgId), typed);
        if (reading.kind === 'label') {
          const named = reading.facts.item;
          weighed = or(exists(tx.select({ one: sql`1` }).from(barcode).where(and(eq(barcode.variantId, variant.id), eq(barcode.code, named)))), sql`upper(${variant.sku}) = ${named.toUpperCase()}`);
        }
      }
      const match = q
        ? or(
            ilike(product.name, `%${q}%`),
            ilike(product.nameTa, `%${q}%`),
            ilike(variant.sku, `${q}%`),
            exists(tx.select({ one: sql`1` }).from(barcode).where(and(eq(barcode.variantId, variant.id), eq(barcode.code, q)))),
            weighed,
          )
        : undefined;
      const rows = await this.baseQuery(tx, ctx.orgId).where(and(eq(product.orgId, ctx.orgId), isNull(product.deletedAt), isNull(variant.deletedAt), match)).orderBy(asc(product.name)).limit(take);
      return this.views(tx, rows);
    });
  }

  async getProduct(ctx: TenantContext, id: string): Promise<ProductView> {
    if (!UUID.test(id)) throw new BadRequestException('product id must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const rows = await this.baseQuery(tx, ctx.orgId).where(and(eq(product.id, id), eq(product.orgId, ctx.orgId), isNull(product.deletedAt), isNull(variant.deletedAt)));
      const [view] = await this.views(tx, rows);
      if (!view) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
      return view;
    });
  }

  /** Create a product with its default variant and optional barcode; the body uses the import columns. */
  async createProduct(ctx: TenantContext, body: Record<string, unknown>): Promise<ProductView> {
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const refs = await this.references(tx);
      const [row] = this.validate([this.asStrings(body)], refs);
      await this.assertBarcodeFree(tx, ctx.orgId, row.barcode);
      const created = await this.insertProduct(tx, ctx, row, refs);
      await this.audit.record(tx, ctx, {
        entity: 'product',
        entityId: created.productId,
        action: 'create',
        after: { name: row.name, nameTa: row.nameTa, sku: created.sku, sellingPrice: row.sellingPrice, mrp: row.mrp, taxClass: row.taxClassCode, unit: row.unitCode, barcode: row.barcode },
      });
      return this.getProductIn(tx, ctx.orgId, created.productId);
    });
  }

  /** Update product fields and the default variant's prices; a new barcode is added as primary. */
  async updateProduct(ctx: TenantContext, id: string, body: Record<string, unknown>): Promise<ProductView> {
    if (!UUID.test(id)) throw new BadRequestException('product id must be a UUID');
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const current = await this.getProductIn(tx, ctx.orgId, id);
      const refs = await this.references(tx);
      const merged: Record<string, string> = {
        sku: current.variant.sku,
        name: current.name,
        name_ta: current.nameTa ?? '',
        category: current.categoryName ?? '',
        unit: current.unit.code,
        hsn: current.hsnCode ?? '',
        tax_class: current.taxClass.code,
        mrp: current.variant.mrp === null ? '' : String(current.variant.mrp),
        selling_price: String(current.variant.sellingPrice),
        cost_price: current.variant.costPrice === null ? '' : String(current.variant.costPrice),
        barcode: '',
        is_loose: current.isLoose ? 'yes' : 'no',
        reorder_level: current.variant.reorderLevel === null ? '' : String(current.variant.reorderLevel),
        track_batches: current.trackBatches ? 'yes' : 'no',
        ...this.asStrings(body),
      };
      const [row] = this.validate([merged], refs);
      if (row.barcode && !current.barcodes.includes(row.barcode)) await this.assertBarcodeFree(tx, ctx.orgId, row.barcode);

      const categoryId = row.category ? await this.categoryId(tx, ctx, row.category) : null;
      await tx
        .update(product)
        .set({
          name: row.name,
          nameTa: row.nameTa ?? null,
          categoryId,
          hsnCode: row.hsnCode ?? null,
          taxClassId: refs.taxClassIds.get(row.taxClassCode) as string,
          baseUnitId: refs.unitIds.get(row.unitCode) as string,
          isLoose: row.isLoose,
          trackBatches: row.trackBatches ?? current.trackBatches,
          updatedAt: new Date(),
        })
        .where(eq(product.id, id));
      await tx
        .update(variant)
        .set({ sku: row.sku ?? current.variant.sku, mrp: money(row.mrp), sellingPrice: money(row.sellingPrice) as string, costPrice: money(row.costPrice), reorderLevel: qty(row.reorderLevel), updatedAt: new Date() })
        .where(eq(variant.id, current.variant.id));
      if (row.barcode && !current.barcodes.includes(row.barcode)) {
        await tx.update(barcode).set({ isPrimary: false }).where(eq(barcode.variantId, current.variant.id));
        await tx.insert(barcode).values({ orgId: ctx.orgId, variantId: current.variant.id, code: row.barcode, kind: barcodeKind(row.barcode), isPrimary: true });
      }

      const after = await this.getProductIn(tx, ctx.orgId, id);
      const changes = this.diff(current, after);
      if (Object.keys(changes.after).length) {
        await this.audit.record(tx, ctx, { entity: 'product', entityId: id, action: 'update', before: changes.before, after: changes.after });
      }
      if (current.variant.sellingPrice !== after.variant.sellingPrice || current.variant.mrp !== after.variant.mrp || current.variant.costPrice !== after.variant.costPrice) {
        await this.audit.record(tx, ctx, {
          entity: 'variant',
          entityId: current.variant.id,
          action: 'price',
          before: { sellingPrice: current.variant.sellingPrice, mrp: current.variant.mrp, costPrice: current.variant.costPrice },
          after: { sellingPrice: after.variant.sellingPrice, mrp: after.variant.mrp, costPrice: after.variant.costPrice },
        });
      }
      return after;
    });
  }

  /**
   * Import rows (the CSV already parsed to objects). `validate` reports;
   * `commit` writes everything in one transaction, or nothing when any row
   * fails. Rows match existing items by SKU, else by barcode; matches update.
   */
  async importProducts(ctx: TenantContext, mode: 'validate' | 'commit', raw: unknown): Promise<ImportReport> {
    await this.permissions.require(ctx, MANAGE);
    if (!Array.isArray(raw) || raw.some((r) => typeof r !== 'object' || r === null)) throw new BadRequestException('rows must be a list of objects');
    if (raw.length === 0) throw new BadRequestException('rows is empty');
    if (raw.length > IMPORT_BATCH_LIMIT) throw new BadRequestException(`At most ${IMPORT_BATCH_LIMIT} rows per request; send the file in batches`);
    const rowsIn = (raw as Record<string, unknown>[]).map((r) => this.asStrings(r));

    return withTenant(this.handle.db, ctx, async (tx) => {
      const refs = await this.references(tx);
      const { rows, errors } = parseImportRows(rowsIn, refs);
      // Barcodes already attached to a different item are a row error, not a crash at commit.
      const codes = rows.map((r) => r.barcode).filter((c): c is string => Boolean(c));
      const owned = codes.length
        ? await tx
            .select({ code: barcode.code, sku: variant.sku, mrp: variant.mrp })
            .from(barcode)
            .innerJoin(variant, eq(variant.id, barcode.variantId))
            .where(and(eq(barcode.orgId, ctx.orgId), inArray(barcode.code, codes)))
        : [];
      for (const r of rows) {
        const hit = owned.find((o) => o.code === r.barcode);
        if (hit && r.sku && hit.sku.toUpperCase() !== r.sku.toUpperCase()) errors.push({ row: r.row, field: 'barcode', message: `Already on item ${hit.sku}` });
      }
      // A row without an MRP leaves the item's MRP as it is, so its price is held against that one.
      const unsaid = rows.filter((r) => r.mrp === undefined);
      const skus = unsaid.map((r) => r.sku?.toUpperCase()).filter((s): s is string => Boolean(s));
      const known = skus.length
        ? await tx
            .select({ sku: variant.sku, mrp: variant.mrp })
            .from(variant)
            .where(and(eq(variant.orgId, ctx.orgId), isNull(variant.deletedAt), inArray(sql`upper(${variant.sku})`, skus)))
        : [];
      for (const r of unsaid) {
        const item = known.find((k) => k.sku.toUpperCase() === r.sku?.toUpperCase()) ?? owned.find((o) => o.code === r.barcode);
        if (item && item.mrp !== null && aboveMrp(r.sellingPrice, Number(item.mrp))) errors.push(this.aboveMrpOf(r.row, Number(item.mrp)));
      }
      errors.sort((a, b) => a.row - b.row);
      const valid = rows.filter((r) => !errors.some((e) => e.row === r.row));
      const report: ImportReport = { mode, total: rowsIn.length, valid: valid.length, errors, created: 0, updated: 0 };
      if (mode === 'validate' || errors.length) return report;

      Object.assign(report, await this.writeRows(tx, ctx, valid, refs));
      await this.audit.record(tx, ctx, { entity: 'catalogue', entityId: ctx.orgId, action: 'import', after: { total: report.total, created: report.created, updated: report.updated } });
      return report;
    });
  }

  // ---- helpers -----------------------------------------------------------------------

  private baseQuery(tx: Tx, orgId: string) {
    void orgId;
    return tx
      .select({ p: product, v: variant, u: unit, c: taxClass, categoryName: category.name })
      .from(product)
      .innerJoin(variant, eq(variant.productId, product.id))
      .innerJoin(unit, eq(unit.id, product.baseUnitId))
      .innerJoin(taxClass, eq(taxClass.id, product.taxClassId))
      .leftJoin(category, eq(category.id, product.categoryId));
  }

  private async views(tx: Tx, rows: Array<{ p: typeof product.$inferSelect; v: typeof variant.$inferSelect; u: typeof unit.$inferSelect; c: typeof taxClass.$inferSelect; categoryName: string | null }>): Promise<ProductView[]> {
    if (rows.length === 0) return [];
    const variantIds = rows.map((r) => r.v.id);
    const codes = await tx.select({ variantId: barcode.variantId, code: barcode.code, isPrimary: barcode.isPrimary }).from(barcode).where(inArray(barcode.variantId, variantIds));
    const rates = await tx.select().from(taxRate).where(inArray(taxRate.taxClassId, [...new Set(rows.map((r) => r.c.id))]));
    const rateRows = this.rateRows(rows.map((r) => r.c), rates);
    const day = today();
    return rows.map(({ p, v, u, c, categoryName }) => ({
      id: p.id,
      name: p.name,
      nameTa: p.nameTa,
      description: p.description,
      type: p.type,
      categoryId: p.categoryId,
      categoryName,
      hsnCode: p.hsnCode,
      isLoose: p.isLoose,
      trackBatches: p.trackBatches,
      unit: { id: u.id, code: u.code, name: u.name, nameTa: u.nameTa, decimals: u.decimals },
      taxClass: { id: c.id, code: c.code, name: c.name, nameTa: c.nameTa, ratePercent: rateOn(rateRows, c.code, day)?.ratePercent ?? null },
      variant: { id: v.id, sku: v.sku, mrp: num(v.mrp), sellingPrice: Number(v.sellingPrice), costPrice: num(v.costPrice), reorderLevel: num(v.reorderLevel), scaleCode: v.scaleCode },
      barcodes: codes
        .filter((b) => b.variantId === v.id)
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map((b) => b.code),
      updatedAt: p.updatedAt,
    }));
  }

  /** The shop's barcode scheme as it stands, or the one a shop starts with. */
  async schemeIn(tx: Tx, orgId: string): Promise<BarcodeScheme> {
    const [row] = await tx.select().from(barcodeScheme).where(eq(barcodeScheme.orgId, orgId));
    if (!row) return { ...DEFAULT_SCHEME };
    return {
      itemPrefix: row.itemPrefix,
      weighedPrefix: row.weighedPrefix,
      weighedItemDigits: row.weighedItemDigits,
      weighedVerifier: row.weighedVerifier,
      weighedValue: row.weighedValue === 'price' ? 'price' : 'weight',
      weighedDecimals: row.weighedDecimals,
    };
  }

  /** The products, not removed, that a condition picks: for whoever looks an item up inside a transaction of its own. */
  async productsIn(tx: Tx, orgId: string, condition: SQL | undefined, limit = 2): Promise<ProductView[]> {
    const rows = await this.baseQuery(tx, orgId).where(and(eq(product.orgId, orgId), isNull(product.deletedAt), isNull(variant.deletedAt), condition)).orderBy(asc(product.name)).limit(limit);
    return this.views(tx, rows);
  }

  async getProductIn(tx: Tx, orgId: string, id: string): Promise<ProductView> {
    const rows = await this.baseQuery(tx, orgId).where(and(eq(product.id, id), eq(product.orgId, orgId), isNull(variant.deletedAt)));
    const [view] = await this.views(tx, rows);
    if (!view) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
    return view;
  }

  private rateRows(classes: Array<{ id: string; code: string }>, rates: Array<typeof taxRate.$inferSelect>): TaxRateRow[] {
    const codeById = new Map(classes.map((c) => [c.id, c.code]));
    return rates
      .filter((r) => codeById.has(r.taxClassId))
      .map((r) => ({ taxClassCode: codeById.get(r.taxClassId) as string, ratePercent: Number(r.ratePercent), cessPercent: Number(r.cessPercent), effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo }));
  }

  /** Units and tax classes visible to the organisation, as the validator and the writers need them. */
  private async references(tx: Tx): Promise<ImportContext & { unitIds: Map<string, string>; taxClassIds: Map<string, string> }> {
    const units = await tx.select().from(unit);
    const classes = await tx.select().from(taxClass);
    return {
      unitCodes: new Set(units.map((u) => u.code.toUpperCase())),
      unitDecimals: new Map(units.map((u) => [u.code.toUpperCase(), u.decimals])),
      taxClassCodes: new Set(classes.map((c) => c.code.toUpperCase())),
      unitIds: new Map(units.map((u) => [u.code.toUpperCase(), u.id])),
      taxClassIds: new Map(classes.map((c) => [c.code.toUpperCase(), c.id])),
    };
  }

  private validate(rows: Record<string, string>[], refs: ImportContext): ImportRow[] {
    const result = parseImportRows(rows, refs);
    if (result.errors.length) {
      throw new BadRequestException({ message: 'Validation failed', errors: result.errors.map(({ field, message, code }) => ({ field, message, code })) });
    }
    return result.rows;
  }

  private asStrings(body: Record<string, unknown>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) {
      if (v === undefined || v === null) continue;
      out[k] = typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
    }
    return out;
  }

  private async assertBarcodeFree(tx: Tx, orgId: string, code: string | undefined): Promise<void> {
    if (!code) return;
    const [hit] = await tx.select({ sku: variant.sku }).from(barcode).innerJoin(variant, eq(variant.id, barcode.variantId)).where(and(eq(barcode.orgId, orgId), eq(barcode.code, code)));
    if (hit) throw new ConflictException({ message: `Barcode already on item ${hit.sku}`, code: 'BARCODE_IN_USE', sku: hit.sku });
  }

  private async categoryId(tx: Tx, ctx: TenantContext, name: string): Promise<string> {
    const [existing] = await tx.select({ id: category.id }).from(category).where(and(eq(category.orgId, ctx.orgId), eq(category.name, name)));
    if (existing) return existing.id;
    const [row] = await tx.insert(category).values({ orgId: ctx.orgId, name }).returning({ id: category.id });
    return row.id;
  }

  private aboveMrpOf(row: number, mrp: number): ImportRowError {
    return { row, field: 'selling_price', message: `Above the item's MRP of ${mrp.toFixed(2)}`, code: 'ABOVE_MRP' };
  }

  /**
   * Writes the rows of a file. They are gone through one after another in memory, as a later row may change what an earlier
   * one made; the database is asked once before and told once after, so that a file of 2,000 rows is no 20,000 questions.
   */
  private async writeRows(tx: Tx, ctx: TenantContext, rows: ImportRow[], refs: { unitIds: Map<string, string>; taxClassIds: Map<string, string> }): Promise<{ created: number; updated: number }> {
    const { orgId } = ctx;
    const skus = rows.flatMap((r) => (r.sku ? [r.sku.toUpperCase()] : []));
    const codes = rows.flatMap((r) => (r.barcode ? [r.barcode] : []));
    const { rows: known } = await tx.execute<KnownItem>(sql`
      SELECT p.id AS "productId", v.id AS "variantId", v.sku, p.name, p.name_ta AS "nameTa", p.category_id AS "categoryId", p.hsn_code AS "hsnCode", p.tax_class_id AS "taxClassId", p.base_unit_id AS "unitId", p.is_loose AS "isLoose", p.track_batches AS "trackBatches",
        v.mrp, v.selling_price AS "sellingPrice", v.cost_price AS "costPrice", v.reorder_level AS "reorderLevel", ARRAY(SELECT b.code FROM catalogue.barcode b WHERE b.variant_id = v.id) AS barcodes
      FROM catalogue.variant v JOIN catalogue.product p ON p.id = v.product_id
      WHERE v.org_id = ${orgId} AND v.deleted_at IS NULL
        AND (upper(v.sku) IN (SELECT jsonb_array_elements_text(${JSON.stringify(skus)}::jsonb)) OR v.id IN (SELECT b.variant_id FROM catalogue.barcode b WHERE b.org_id = ${orgId} AND b.code IN (SELECT jsonb_array_elements_text(${JSON.stringify(codes)}::jsonb))))
      ORDER BY v.id`);
    const bySku = new Map<string, ImportItem>();
    const byCode = new Map<string, ImportItem>();
    for (const k of known) {
      const item: ImportItem = { ...k, mrp: num(k.mrp), sellingPrice: Number(k.sellingPrice), costPrice: num(k.costPrice), reorderLevel: num(k.reorderLevel), barcodes: new Set(k.barcodes), isNew: false };
      if (!bySku.has(k.sku.toUpperCase())) bySku.set(k.sku.toUpperCase(), item);
      for (const code of k.barcodes) byCode.set(code, item);
    }
    const categories = new Map((await tx.select({ id: category.id, name: category.name }).from(category).where(eq(category.orgId, orgId))).map((c) => [c.name, c.id]));
    const missing = [...new Set(rows.flatMap((r) => (r.category && !categories.has(r.category) ? [r.category] : [])))];
    if (missing.length) for (const c of await tx.insert(category).values(missing.map((name) => ({ orgId, name }))).returning({ id: category.id, name: category.name })) categories.set(c.name, c.id);
    const ids = (await tx.execute<{ id: string }>(sql`SELECT uuidv7() AS id FROM generate_series(1, ${rows.length * 2})`)).rows.map((r) => r.id);
    const free = await this.freeSkus(tx, orgId, rows.filter((r) => !r.sku).length);

    const touched = new Set<ImportItem>();
    const added = new Map<string, { variantId: string; code: string; kind: string }>();
    const prices: AuditEntry[] = [];
    let created = 0;
    let updated = 0;
    let next = 0;
    for (const row of rows) {
      const found = (row.sku ? bySku.get(row.sku.toUpperCase()) : undefined) ?? (row.barcode ? byCode.get(row.barcode) : undefined);
      // Looked at once more on the item as it now is: an earlier row of the same file may have lowered its MRP. Nothing of the file is kept.
      const mrp = row.mrp ?? found?.mrp ?? null;
      if (found && mrp !== null && aboveMrp(row.sellingPrice, mrp)) throw new BadRequestException({ message: 'Validation failed', errors: [this.aboveMrpOf(row.row, mrp)] });
      const item: ImportItem = found ?? {
        productId: ids[next++], variantId: ids[next++], sku: row.sku ?? (free.pop() as string), isNew: true,
        name: '', nameTa: null, categoryId: null, hsnCode: null, taxClassId: '', unitId: '', isLoose: false, trackBatches: false, mrp: null, sellingPrice: 0, costPrice: null, reorderLevel: null, barcodes: new Set(),
      };
      if (found) {
        updated++;
        if (found.sellingPrice !== row.sellingPrice || (row.mrp !== undefined && found.mrp !== row.mrp)) {
          prices.push({ entity: 'variant', entityId: found.variantId, action: 'price', reason: 'import', before: { sellingPrice: found.sellingPrice, mrp: found.mrp }, after: { sellingPrice: row.sellingPrice, mrp } });
        }
      } else created++;
      // What a row does not say stays as it is.
      Object.assign(item, {
        name: row.name, nameTa: row.nameTa ?? item.nameTa, categoryId: row.category ? categories.get(row.category) : item.categoryId, hsnCode: row.hsnCode ?? item.hsnCode,
        taxClassId: refs.taxClassIds.get(row.taxClassCode), unitId: refs.unitIds.get(row.unitCode), isLoose: row.isLoose, trackBatches: row.trackBatches ?? item.trackBatches,
        mrp, sellingPrice: row.sellingPrice, costPrice: row.costPrice ?? item.costPrice, reorderLevel: row.reorderLevel ?? item.reorderLevel,
      });
      if (row.barcode && !item.barcodes.has(row.barcode)) {
        item.barcodes.add(row.barcode);
        // The last one named is the one on the label.
        added.delete(item.variantId + row.barcode);
        added.set(item.variantId + row.barcode, { variantId: item.variantId, code: row.barcode, kind: barcodeKind(row.barcode) });
        byCode.set(row.barcode, item);
      }
      bySku.set(item.sku.toUpperCase(), item);
      touched.add(item);
    }

    const all = [...touched].map((i) => ({ ...i, barcodes: undefined, mrp: money(i.mrp ?? undefined), sellingPrice: money(i.sellingPrice), costPrice: money(i.costPrice ?? undefined), reorderLevel: qty(i.reorderLevel ?? undefined) }));
    const table = (of: typeof all) => sql`jsonb_to_recordset(${JSON.stringify(of)}::jsonb) AS x("productId" uuid, "variantId" uuid, sku text, name text, "nameTa" text, "categoryId" uuid, "hsnCode" text, "taxClassId" uuid, "unitId" uuid, "isLoose" boolean, "trackBatches" boolean, mrp numeric, "sellingPrice" numeric, "costPrice" numeric, "reorderLevel" numeric)`;
    const [fresh, old] = [all.filter((i) => i.isNew), all.filter((i) => !i.isNew)];
    if (fresh.length) {
      await tx.execute(sql`INSERT INTO catalogue.product (id, org_id, category_id, name, name_ta, tax_class_id, hsn_code, base_unit_id, is_loose, track_batches) SELECT x."productId", ${orgId}::uuid, x."categoryId", x.name, x."nameTa", x."taxClassId", x."hsnCode", x."unitId", x."isLoose", x."trackBatches" FROM ${table(fresh)}`);
      await tx.execute(sql`INSERT INTO catalogue.variant (id, org_id, product_id, sku, mrp, selling_price, cost_price, reorder_level) SELECT x."variantId", ${orgId}::uuid, x."productId", x.sku, x.mrp, x."sellingPrice", x."costPrice", x."reorderLevel" FROM ${table(fresh)}`);
    }
    if (old.length) {
      await tx.execute(sql`UPDATE catalogue.product p SET name = x.name, name_ta = x."nameTa", category_id = x."categoryId", hsn_code = x."hsnCode", tax_class_id = x."taxClassId", base_unit_id = x."unitId", is_loose = x."isLoose", track_batches = x."trackBatches", updated_at = now() FROM ${table(old)} WHERE p.org_id = ${orgId} AND p.id = x."productId"`);
      await tx.execute(sql`UPDATE catalogue.variant v SET mrp = x.mrp, selling_price = x."sellingPrice", cost_price = x."costPrice", reorder_level = x."reorderLevel", updated_at = now() FROM ${table(old)} WHERE v.org_id = ${orgId} AND v.id = x."variantId"`);
    }
    if (added.size) {
      const last = new Map([...added.values()].map((c) => [c.variantId, c.code]));
      const list = [...added.values()].map((c) => ({ ...c, first: last.get(c.variantId) === c.code }));
      await tx.execute(sql`UPDATE catalogue.barcode SET is_primary = false WHERE org_id = ${orgId} AND is_primary AND variant_id IN (SELECT jsonb_array_elements_text(${JSON.stringify([...last.keys()])}::jsonb)::uuid)`);
      await tx.execute(sql`INSERT INTO catalogue.barcode (org_id, variant_id, code, kind, is_primary) SELECT ${orgId}::uuid, x."variantId", x.code, x.kind::catalogue.barcode_kind, x.first FROM jsonb_to_recordset(${JSON.stringify(list)}::jsonb) AS x("variantId" uuid, code text, kind text, first boolean)`);
    }
    await this.audit.recordAll(tx, ctx, prices);
    return { created, updated };
  }

  private async insertProduct(tx: Tx, ctx: TenantContext, row: ImportRow, refs: { unitIds: Map<string, string>; taxClassIds: Map<string, string> }): Promise<{ productId: string; variantId: string; sku: string }> {
    const categoryId = row.category ? await this.categoryId(tx, ctx, row.category) : null;
    const [p] = await tx
      .insert(product)
      .values({
        orgId: ctx.orgId,
        categoryId,
        name: row.name,
        nameTa: row.nameTa ?? null,
        taxClassId: refs.taxClassIds.get(row.taxClassCode) as string,
        hsnCode: row.hsnCode ?? null,
        baseUnitId: refs.unitIds.get(row.unitCode) as string,
        isLoose: row.isLoose,
        trackBatches: row.trackBatches ?? false,
      })
      .returning({ id: product.id });
    const sku = row.sku ?? (await this.freeSkus(tx, ctx.orgId, 1))[0];
    const [v] = await tx
      .insert(variant)
      .values({ orgId: ctx.orgId, productId: p.id, sku, mrp: money(row.mrp), sellingPrice: money(row.sellingPrice) as string, costPrice: money(row.costPrice), reorderLevel: qty(row.reorderLevel) })
      .returning({ id: variant.id });
    if (row.barcode) await tx.insert(barcode).values({ orgId: ctx.orgId, variantId: v.id, code: row.barcode, kind: barcodeKind(row.barcode), isPrimary: true });
    return { productId: p.id, variantId: v.id, sku };
  }

  /** Readable generated SKUs (I + 7 unambiguous characters) that no live variant uses. */
  private async freeSkus(tx: Tx, orgId: string, count: number): Promise<string[]> {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const free = new Set<string>();
    for (let attempt = 0; attempt < 8 && free.size < count; attempt++) {
      const made = Array.from({ length: count - free.size }, () => 'I' + Array.from({ length: 7 }, () => alphabet[randomInt(alphabet.length)]).join(''));
      const { rows: used } = await tx.execute<{ sku: string }>(sql`SELECT sku FROM catalogue.variant WHERE org_id = ${orgId} AND deleted_at IS NULL AND sku IN (SELECT jsonb_array_elements_text(${JSON.stringify(made)}::jsonb))`);
      for (const sku of made) if (!used.some((u) => u.sku === sku)) free.add(sku);
    }
    if (free.size < count) throw new ConflictException('Could not allocate a SKU; retry');
    return [...free];
  }

  private diff(before: ProductView, after: ProductView): { before: Record<string, unknown>; after: Record<string, unknown> } {
    const fields: Array<[string, unknown, unknown]> = [
      ['name', before.name, after.name],
      ['nameTa', before.nameTa, after.nameTa],
      ['categoryName', before.categoryName, after.categoryName],
      ['hsnCode', before.hsnCode, after.hsnCode],
      ['taxClass', before.taxClass.code, after.taxClass.code],
      ['unit', before.unit.code, after.unit.code],
      ['isLoose', before.isLoose, after.isLoose],
      ['trackBatches', before.trackBatches, after.trackBatches],
      ['sku', before.variant.sku, after.variant.sku],
      ['barcodes', before.barcodes.join(','), after.barcodes.join(',')],
      ['sellingPrice', before.variant.sellingPrice, after.variant.sellingPrice],
      ['mrp', before.variant.mrp, after.variant.mrp],
      ['costPrice', before.variant.costPrice, after.variant.costPrice],
      ['reorderLevel', before.variant.reorderLevel, after.variant.reorderLevel],
    ];
    const b: Record<string, unknown> = {};
    const a: Record<string, unknown> = {};
    for (const [k, x, y] of fields) {
      if (x !== y) {
        b[k] = x;
        a[k] = y;
      }
    }
    return { before: b, after: a };
  }
}

function barcodeKind(code: string): 'ean' | 'upc' | 'internal' {
  if (/^\d{13}$/.test(code) && isValidEan13(code)) return 'ean';
  if (/^\d{12}$/.test(code)) return 'upc';
  return 'internal';
}
