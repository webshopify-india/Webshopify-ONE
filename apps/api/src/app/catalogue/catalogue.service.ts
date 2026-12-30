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
import { AuditService } from '../platform/audit.service';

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

      for (const row of valid) {
        const existing = await this.findExisting(tx, ctx.orgId, row);
        if (existing) {
          const before = await this.getProductIn(tx, ctx.orgId, existing.productId);
          // Looked at once more on the item as it now is: an earlier row of the same file may have lowered its MRP. Nothing of the file is kept.
          const mrp = row.mrp ?? before.variant.mrp;
          if (mrp !== null && aboveMrp(row.sellingPrice, mrp)) throw new BadRequestException({ message: 'Validation failed', errors: [this.aboveMrpOf(row.row, mrp)] });
          const categoryId = row.category ? await this.categoryId(tx, ctx, row.category) : before.categoryId;
          await tx
            .update(product)
            .set({ name: row.name, nameTa: row.nameTa ?? before.nameTa, categoryId, hsnCode: row.hsnCode ?? before.hsnCode, taxClassId: refs.taxClassIds.get(row.taxClassCode) as string, baseUnitId: refs.unitIds.get(row.unitCode) as string, isLoose: row.isLoose, trackBatches: row.trackBatches ?? before.trackBatches, updatedAt: new Date() })
            .where(eq(product.id, existing.productId));
          await tx
            .update(variant)
            .set({ mrp: row.mrp === undefined ? money(before.variant.mrp ?? undefined) : money(row.mrp), sellingPrice: money(row.sellingPrice) as string, costPrice: row.costPrice === undefined ? money(before.variant.costPrice ?? undefined) : money(row.costPrice), reorderLevel: row.reorderLevel === undefined ? qty(before.variant.reorderLevel ?? undefined) : qty(row.reorderLevel), updatedAt: new Date() })
            .where(eq(variant.id, existing.variantId));
          if (row.barcode && !before.barcodes.includes(row.barcode)) {
            await tx.update(barcode).set({ isPrimary: false }).where(eq(barcode.variantId, existing.variantId));
            await tx.insert(barcode).values({ orgId: ctx.orgId, variantId: existing.variantId, code: row.barcode, kind: barcodeKind(row.barcode), isPrimary: true });
          }
          if (before.variant.sellingPrice !== row.sellingPrice || (row.mrp !== undefined && before.variant.mrp !== row.mrp)) {
            await this.audit.record(tx, ctx, {
              entity: 'variant',
              entityId: existing.variantId,
              action: 'price',
              reason: 'import',
              before: { sellingPrice: before.variant.sellingPrice, mrp: before.variant.mrp },
              after: { sellingPrice: row.sellingPrice, mrp: row.mrp ?? before.variant.mrp },
            });
          }
          report.updated++;
        } else {
          await this.insertProduct(tx, ctx, row, refs);
          report.created++;
        }
      }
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

  private async findExisting(tx: Tx, orgId: string, row: ImportRow): Promise<{ productId: string; variantId: string } | undefined> {
    if (row.sku) {
      const [v] = await tx.select({ productId: variant.productId, variantId: variant.id }).from(variant).where(and(eq(variant.orgId, orgId), isNull(variant.deletedAt), sql`upper(${variant.sku}) = ${row.sku.toUpperCase()}`));
      if (v) return v;
    }
    if (row.barcode) {
      const [b] = await tx
        .select({ productId: variant.productId, variantId: variant.id })
        .from(barcode)
        .innerJoin(variant, eq(variant.id, barcode.variantId))
        .where(and(eq(barcode.orgId, orgId), eq(barcode.code, row.barcode), isNull(variant.deletedAt)));
      if (b) return b;
    }
    return undefined;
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
    const sku = row.sku ?? (await this.freeSku(tx, ctx.orgId));
    const [v] = await tx
      .insert(variant)
      .values({ orgId: ctx.orgId, productId: p.id, sku, mrp: money(row.mrp), sellingPrice: money(row.sellingPrice) as string, costPrice: money(row.costPrice), reorderLevel: qty(row.reorderLevel) })
      .returning({ id: variant.id });
    if (row.barcode) await tx.insert(barcode).values({ orgId: ctx.orgId, variantId: v.id, code: row.barcode, kind: barcodeKind(row.barcode), isPrimary: true });
    return { productId: p.id, variantId: v.id, sku };
  }

  /** A readable generated SKU (I + 7 unambiguous characters) that no live variant uses. */
  private async freeSku(tx: Tx, orgId: string): Promise<string> {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 8; attempt++) {
      const sku = 'I' + Array.from({ length: 7 }, () => alphabet[randomInt(alphabet.length)]).join('');
      const [hit] = await tx.select({ id: variant.id }).from(variant).where(and(eq(variant.orgId, orgId), eq(variant.sku, sku), isNull(variant.deletedAt)));
      if (!hit) return sku;
    }
    throw new ConflictException('Could not allocate a SKU; retry');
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
