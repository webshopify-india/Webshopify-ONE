import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  MAX_ITEM_SEQUENCE,
  barcode,
  barcodeScheme,
  inStoreNumber,
  maxScaleCode,
  parseScheme,
  product,
  readScan,
  variant,
  weighedSale,
  type BarcodeScheme,
} from '@webshopify-one/catalogue';
import { withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { CatalogueService, type ProductView } from './catalogue.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGE = 'catalogue.product.manage';

export interface SchemeView {
  scheme: BarcodeScheme;
  /** How many items the shop has numbered so far. */
  itemsNumbered: number;
  /** The largest scale code any item holds, so that the layout is not made too short for it. */
  largestScaleCode: number | null;
  can: { manage: boolean };
}

export interface ScanView {
  /**
   * How the item was found: by a barcode it holds, by one of the shop's weight or price barcodes, by its SKU, or by
   * the QR code of one of the shop's own labels.
   */
  how: 'barcode' | 'weighed' | 'sku' | 'label';
  code: string;
  product: ProductView;
  /** How much of it: one, or what the code carries. */
  quantity: number;
  /** For how much: the item's price for that quantity, or the price the code carries. */
  price: number;
  /** For a label: what that quantity costs at the item's price today, which may no longer be what the label says. */
  priceNow?: number;
  /** For a label: the batch and the dates it names, as it names them; they are not looked up here. */
  batchNo?: string;
  expiryDate?: string;
  packedOn?: string;
}

const invalid = (errors: Array<{ field: string; message: string; code?: string }>) => new BadRequestException({ message: 'Validation failed', errors });

/**
 * The shop's own barcodes (WSO-042, ADR-021): the scheme, the number an item
 * without a barcode is given, the item's code on the scale, and what a scanned
 * code stands for. The rules themselves are pure functions in the catalogue
 * library, the same ones the admin draws labels with.
 */
@Injectable()
export class BarcodesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly catalogue: CatalogueService,
  ) {}

  /** The scheme as it stands. Open to every member: a label is drawn with it. */
  async scheme(ctx: TenantContext): Promise<SchemeView> {
    const manage = await this.permissions.has(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, (tx) => this.view(tx, ctx.orgId, manage));
  }

  /** Change the scheme. Numbers already given keep working: each is kept whole on its item. */
  async updateScheme(ctx: TenantContext, body: Record<string, unknown>): Promise<SchemeView> {
    await this.permissions.require(ctx, MANAGE);
    const { value, errors } = parseScheme(body);
    if (errors.length > 0) throw invalid(errors);
    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.hold(tx, ctx.orgId);
      const before = await this.catalogue.schemeIn(tx, ctx.orgId);
      const largest = await this.largestScaleCode(tx, ctx.orgId);
      if (largest !== null && largest > maxScaleCode(value)) {
        throw new ConflictException({ message: `An item holds scale code ${largest}: it needs more digits than this layout has`, code: 'SCALE_CODES_TOO_LONG', largestScaleCode: largest });
      }
      await tx
        .update(barcodeScheme)
        .set({
          itemPrefix: value.itemPrefix,
          weighedPrefix: value.weighedPrefix,
          weighedItemDigits: value.weighedItemDigits,
          weighedVerifier: value.weighedVerifier,
          weighedValue: value.weighedValue,
          weighedDecimals: value.weighedDecimals,
          updatedBy: ctx.userId,
          updatedAt: new Date(),
        })
        .where(eq(barcodeScheme.orgId, ctx.orgId));
      await this.audit.record(tx, ctx, { entity: 'barcode_scheme', entityId: ctx.orgId, action: 'update', before: { ...before }, after: { ...value } });
      return this.view(tx, ctx.orgId, true);
    });
  }

  /** Give an item that has no barcode the shop's next number. */
  async giveBarcode(ctx: TenantContext, productId: string): Promise<ProductView> {
    if (!UUID.test(productId)) throw new BadRequestException('product id must be a UUID');
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      // One number at a time: whoever holds the scheme's row takes the next. The item is read after that,
      // so that the same item asked for twice at once is seen to have its barcode the second time.
      const row = await this.hold(tx, ctx.orgId);
      const item = await this.catalogue.getProductIn(tx, ctx.orgId, productId);
      if (item.barcodes.length > 0) throw new ConflictException({ message: 'This item has a barcode already', code: 'HAS_BARCODE', barcode: item.barcodes[0] });
      // Numbers typed in or imported by hand may already sit where the run has got to, many of them when a
      // catalogue was copied from another shop: they are stepped over, however many there are.
      let next = row.nextItemNumber;
      let code: string | undefined;
      while (code === undefined && next <= MAX_ITEM_SEQUENCE) {
        const candidates: string[] = [];
        for (let n = next; n < next + 200 && n <= MAX_ITEM_SEQUENCE; n++) candidates.push(inStoreNumber(row.itemPrefix, n));
        const taken = new Set((await tx.select({ code: barcode.code }).from(barcode).where(and(eq(barcode.orgId, ctx.orgId), inArray(barcode.code, candidates)))).map((r) => r.code));
        const free = candidates.findIndex((c) => !taken.has(c));
        if (free >= 0) {
          code = candidates[free];
          next += free;
        } else {
          next += candidates.length;
        }
      }
      if (!code) throw new ConflictException({ message: 'No free number under this prefix: choose another prefix', code: 'NUMBERS_USED_UP' });
      await tx.insert(barcode).values({ orgId: ctx.orgId, variantId: item.variant.id, code, kind: 'internal', isPrimary: true });
      await tx.update(barcodeScheme).set({ nextItemNumber: next + 1 }).where(eq(barcodeScheme.orgId, ctx.orgId));
      await tx.update(product).set({ updatedAt: new Date() }).where(eq(product.id, item.id));
      await this.audit.record(tx, ctx, { entity: 'product', entityId: item.id, action: 'barcode', after: { barcode: code, sku: item.variant.sku } });
      return this.catalogue.getProductIn(tx, ctx.orgId, productId);
    });
  }

  /**
   * Set, change or take away an item's scale code. Body: `{ scaleCode }` with a
   * number, `"next"` for the next one free, or null to take it away. Only an
   * item sold by weight or measure has one.
   */
  async setScaleCode(ctx: TenantContext, productId: string, body: Record<string, unknown>): Promise<ProductView> {
    if (!UUID.test(productId)) throw new BadRequestException('product id must be a UUID');
    await this.permissions.require(ctx, MANAGE);
    const wanted = body['scaleCode'];
    if (wanted !== null && wanted !== 'next' && !(typeof wanted === 'number' && Number.isInteger(wanted) && wanted >= 1)) {
      throw invalid([{ field: 'scaleCode', message: 'A whole number from 1, "next" or null', code: 'SCALE_CODE_FORMAT' }]);
    }
    return withTenant(this.handle.db, ctx, async (tx) => {
      // Held before the item is read, so that two people asking at once are answered one after the other.
      await this.hold(tx, ctx.orgId);
      const item = await this.catalogue.getProductIn(tx, ctx.orgId, productId);
      const before = item.variant.scaleCode;
      let scaleCode: number | null = null;
      if (wanted !== null) {
        if (item.unit.decimals === 0) {
          throw new UnprocessableEntityException({ message: 'Only an item sold by weight or measure has a scale code', code: 'UNIT_NOT_MEASURED', unit: item.unit.code });
        }
        const most = maxScaleCode(await this.catalogue.schemeIn(tx, ctx.orgId));
        if (wanted === 'next') {
          if (before !== null) return item;
          scaleCode = ((await this.largestScaleCode(tx, ctx.orgId)) ?? 0) + 1;
          if (scaleCode > most) {
            // The largest code the layout holds is taken: the lowest one free below it, if there is one.
            const [gap] = (
              await tx.execute<{ free: number | null }>(
                sql`SELECT min(s)::int AS free FROM generate_series(1, ${most}) s
                     WHERE NOT EXISTS (SELECT 1 FROM ${variant} WHERE ${variant.orgId} = ${ctx.orgId} AND ${variant.scaleCode} = s AND ${variant.deletedAt} IS NULL)`,
              )
            ).rows;
            if (!gap || gap.free === null) throw new ConflictException({ message: 'Every scale code this layout has room for is taken', code: 'SCALE_CODES_USED_UP', largest: most });
            scaleCode = Number(gap.free);
          }
        } else {
          scaleCode = wanted as number;
          if (scaleCode > most) throw invalid([{ field: 'scaleCode', message: `Up to ${most}: the shop's barcodes have room for no more digits`, code: 'SCALE_CODE_TOO_LONG' }]);
          const [other] = await tx
            .select({ sku: variant.sku, name: product.name })
            .from(variant)
            .innerJoin(product, eq(product.id, variant.productId))
            .where(and(eq(variant.orgId, ctx.orgId), eq(variant.scaleCode, scaleCode), isNull(variant.deletedAt), sql`${variant.id} <> ${item.variant.id}`));
          if (other) throw new ConflictException({ message: `Scale code ${scaleCode} belongs to ${other.name} (${other.sku})`, code: 'SCALE_CODE_IN_USE', sku: other.sku, name: other.name });
        }
      }
      if (scaleCode === before) return item;
      await tx.update(variant).set({ scaleCode, updatedAt: new Date() }).where(eq(variant.id, item.variant.id));
      await tx.update(product).set({ updatedAt: new Date() }).where(eq(product.id, item.id));
      await this.audit.record(tx, ctx, { entity: 'product', entityId: item.id, action: 'scale_code', before: { scaleCode: before }, after: { scaleCode, sku: item.variant.sku } });
      return this.catalogue.getProductIn(tx, ctx.orgId, productId);
    });
  }

  /**
   * What a scanned code stands for: the item, how much of it and for how much.
   * A barcode an item holds comes first, then one of the shop's weight or price
   * barcodes, then a SKU. Open to every member and counter.
   */
  async scan(ctx: TenantContext, scanned: string | undefined): Promise<ScanView> {
    const raw = (scanned ?? '').trim();
    // A label's QR code says more than a barcode and may hold a space; anything else is a code of 64 characters at most.
    const isLabel = raw.startsWith('W1*');
    const text = isLabel ? raw : raw.replace(/\s/g, '');
    if (text.length === 0 || text.length > (isLabel ? 200 : 64)) throw invalid([{ field: 'code', message: 'A code of 1 to 64 characters', code: 'CODE_NEEDED' }]);
    return withTenant(this.handle.db, ctx, async (tx) => {
      if (isLabel) return this.scanLabel(tx, ctx.orgId, text);
      const held = await this.catalogue.productsIn(tx, ctx.orgId, sql`EXISTS (SELECT 1 FROM ${barcode} WHERE ${barcode.variantId} = ${variant.id} AND ${barcode.code} = ${text})`);
      if (held.length > 0) return { how: 'barcode', code: text, product: held[0], quantity: 1, price: held[0].variant.sellingPrice };

      const reading = readScan(await this.catalogue.schemeIn(tx, ctx.orgId), text);
      if (reading.kind === 'damaged') {
        throw new UnprocessableEntityException({ message: 'This barcode did not read cleanly: scan it again', code: reading.reason });
      }
      if (reading.kind === 'weighed') {
        const [item] = await this.catalogue.productsIn(tx, ctx.orgId, eq(variant.scaleCode, reading.scaleCode));
        if (!item) throw new NotFoundException({ message: `No item holds scale code ${reading.scaleCode}`, code: 'SCALE_CODE_NOT_KNOWN', scaleCode: reading.scaleCode });
        const sale = weighedSale(reading, { sellingPrice: item.variant.sellingPrice, unitDecimals: item.unit.decimals });
        if ('error' in sale) {
          const message = sale.error === 'NO_PRICE' ? 'This item has no price to work the quantity from' : `This item is not sold in parts as fine as ${reading.value}`;
          throw new UnprocessableEntityException({ message, code: sale.error, sku: item.variant.sku });
        }
        return { how: 'weighed', code: text, product: item, quantity: sale.quantity, price: sale.price };
      }

      const bySku = await this.catalogue.productsIn(tx, ctx.orgId, sql`upper(${variant.sku}) = ${text.toUpperCase()}`);
      if (bySku.length > 0) return { how: 'sku', code: text, product: bySku[0], quantity: 1, price: bySku[0].variant.sellingPrice };
      throw new NotFoundException({ message: 'No item has this code', code: 'CODE_NOT_KNOWN' });
    });
  }

  /** One of the shop's own labels: the item by the code the label names, and what else the label says. */
  private async scanLabel(tx: Tx, orgId: string, text: string): Promise<ScanView> {
    const reading = readScan(await this.catalogue.schemeIn(tx, orgId), text);
    if (reading.kind !== 'label') throw new UnprocessableEntityException({ message: 'This label did not read cleanly: scan it again', code: 'LABEL_NOT_READ' });
    const { facts } = reading;
    const [byBarcode] = await this.catalogue.productsIn(tx, orgId, sql`EXISTS (SELECT 1 FROM ${barcode} WHERE ${barcode.variantId} = ${variant.id} AND ${barcode.code} = ${facts.item})`);
    const [item] = byBarcode ? [byBarcode] : await this.catalogue.productsIn(tx, orgId, sql`upper(${variant.sku}) = ${facts.item.toUpperCase()}`);
    if (!item) throw new NotFoundException({ message: 'No item has the code this label names', code: 'CODE_NOT_KNOWN', item: facts.item });
    const quantity = facts.quantity ?? 1;
    // The same rule as for a weight in a barcode: a quantity finer than the item is sold in is refused, not rounded.
    const sale = weighedSale({ value: quantity, valueIs: 'weight' }, { sellingPrice: item.variant.sellingPrice, unitDecimals: item.unit.decimals });
    if ('error' in sale) throw new UnprocessableEntityException({ message: `This item is not sold in parts as fine as ${quantity}`, code: sale.error, sku: item.variant.sku });
    return {
      how: 'label',
      code: text,
      product: item,
      quantity,
      // What the label says is what the buyer was told.
      price: facts.price ?? sale.price,
      priceNow: sale.price,
      ...(facts.batch === undefined ? {} : { batchNo: facts.batch }),
      ...(facts.expiry === undefined ? {} : { expiryDate: facts.expiry }),
      ...(facts.packed === undefined ? {} : { packedOn: facts.packed }),
    };
  }

  /** The rules are those of `scan`; the item itself is not looked up. */
  async reading(ctx: TenantContext, code: string | undefined): Promise<{ scaleCode: number | null; item: string | null }> {
    const reading = readScan(await withTenant(this.handle.db, ctx, (tx) => this.catalogue.schemeIn(tx, ctx.orgId)), (code ?? '').slice(0, 200));
    return { scaleCode: reading.kind === 'weighed' ? reading.scaleCode : null, item: reading.kind === 'label' ? reading.facts.item : null };
  }

  // ---- helpers --------------------------------------------------------------------

  /** The scheme's row, made if the shop has none yet, and held until the transaction ends. */
  private async hold(tx: Tx, orgId: string) {
    await tx.insert(barcodeScheme).values({ orgId }).onConflictDoNothing();
    const [row] = await tx.select().from(barcodeScheme).where(eq(barcodeScheme.orgId, orgId)).for('update');
    return row;
  }

  private async largestScaleCode(tx: Tx, orgId: string): Promise<number | null> {
    const [row] = await tx
      .select({ largest: sql<number | null>`max(${variant.scaleCode})` })
      .from(variant)
      .where(and(eq(variant.orgId, orgId), isNotNull(variant.scaleCode), isNull(variant.deletedAt)));
    return row?.largest === null || row?.largest === undefined ? null : Number(row.largest);
  }

  private async view(tx: Tx, orgId: string, manage: boolean): Promise<SchemeView> {
    const [row] = await tx.select({ next: barcodeScheme.nextItemNumber }).from(barcodeScheme).where(eq(barcodeScheme.orgId, orgId));
    return {
      scheme: await this.catalogue.schemeIn(tx, orgId),
      itemsNumbered: row ? row.next - 1 : 0,
      largestScaleCode: await this.largestScaleCode(tx, orgId),
      can: { manage },
    };
  }
}
