import { Injectable, NotFoundException } from '@nestjs/common';
import { DEFAULT_SCHEME, barcode, barcodeScheme, category, product, taxClass, taxRate, unit, variant, type BarcodeScheme } from '@webshopify-one/catalogue';
import type { Tx } from '@webshopify-one/core';
import { rateOn, type TaxRateRow } from '@webshopify-one/tax';
import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm';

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

const num = (v: string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const today = () => new Date().toISOString().slice(0, 10);

/** Items as they stand, for whoever looks one up inside a transaction of its own. They are written by the engine (ADR-059). */
@Injectable()
export class CatalogueService {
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
}
