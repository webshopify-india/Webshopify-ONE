import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { category, product, unit, variant } from '@webshopify-one/catalogue';
import { user, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import {
  CORRECTION_REASONS,
  batch,
  batchStock,
  belowZeroAfterPosting,
  countDifference,
  countIsOutdated,
  fefoOrder,
  formatQty,
  hasAtMostDecimals,
  isCalendarDay,
  stockCount,
  stockCountLine,
  stockMovement,
  stockSnapshot,
  summariseCount,
  todayInIndia,
  withoutBatch,
  type CountPart,
  type CountStatus,
  type CountSummary,
} from '@webshopify-one/inventory';
import { and, asc, desc, eq, exists, ilike, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { SettingsService } from '../settings/settings.service';
import { InventoryService, type BatchDetails } from './inventory.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Starting a count, posting its differences and cancelling it. */
const MANAGE = 'inventory.stock.adjust';
/** Writing down what is on the shelf. */
const ENTER = 'inventory.count.enter';
/** Seeing what the records said and how the count differs. */
const REVIEW = 'inventory.count.review';
const NO_BATCH = 'none';
const SHOW = ['all', 'counted', 'uncounted', 'differences'] as const;
type Show = (typeof SHOW)[number];
type Body = Record<string, unknown>;

const num = (v: string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));

interface UnitView {
  code: string;
  name: string;
  nameTa: string | null;
  decimals: number;
}

export interface CountPartView {
  part: CountPart;
  batchId: string | null;
  batchNo: string | null;
  expiryDate: string | null;
  /** Null until this part has been counted. */
  lineId: string | null;
  countedQty: number | null;
  countedText: string | null;
  countedAt: Date | null;
  countedBy: string | null;
  /**
   * For those who may review, and null for everyone else: what the records said when the part was
   * counted, and the difference that posting will write.
   */
  bookQty: number | null;
  bookText: string | null;
  difference: number | null;
  differenceText: string | null;
  /** While the count is open: what has come or gone since the part was counted (sales, purchases). */
  movedSince: number | null;
  /** While the count is open: the figure was corrected by hand since; the part has to be counted again. */
  outdated: boolean | null;
}

export interface CountItemView {
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: UnitView;
  /** Kept by batch: counted batch by batch. Otherwise counted as a whole. */
  trackBatches: boolean;
  parts: CountPartView[];
}

export interface CountHeader {
  id: string;
  countNo: number;
  name: string | null;
  category: { id: string; name: string; nameTa: string | null } | null;
  branchId: string;
  status: CountStatus;
  startedAt: Date;
  startedBy: string | null;
  closedAt: Date | null;
  closedBy: string | null;
  closeReason: string | null;
  /** Parts written down so far. */
  counted: number;
  /** Parts that differ from the records; null for those who may not review. */
  differences: number | null;
}

export interface CountView extends CountHeader {
  /** What the person asking may do with this count. */
  can: { enter: boolean; review: boolean; post: boolean };
  /** Items the count covers, and how many of them have at least one part counted. */
  progress: { items: number; itemsCounted: number };
  /** The whole count summed up, for those who may review. */
  summary: CountSummary | null;
  /** The items shown: those asked for, in name order, up to `limit`. `more` says the list was cut. */
  items: CountItemView[];
  more: boolean;
}

interface LineRow {
  id: string;
  variantId: string;
  part: CountPart;
  batchId: string | null;
  batchNo: string | null;
  expiryDate: string | null;
  unitId: string;
  countedQty: number;
  bookQty: number;
  correctionsSeen: number;
  countedAt: Date;
  countedBy: string | null;
  costPrice: number | null;
}

/** What the records hold of some items at one location, now. */
interface Figures {
  onHand: Map<string, number>;
  /** Per item: its batches that have a figure, with what they show. */
  batches: Map<string, Array<{ batchId: string; batchNo: string; expiryDate: string | null; createdAt: Date; onHand: number }>>;
  /** Corrections by hand in the ledger, per item and batch (the key ends in `:` for rows without a batch). */
  corrections: Map<string, number>;
}

/**
 * Stock count sessions (WSO-040, ADR-018; F-INV-008, AC-INV-007). A count is a
 * document: open while people write down what they find, final once posted or
 * cancelled. Each line keeps what the records said of its part at the moment it
 * was counted, so the difference is fixed then; posting writes every difference
 * to the stock ledger once, pointing at its line.
 */
@Injectable()
export class StockCountsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly inventory: InventoryService,
    private readonly access: BranchAccessService,
  ) {}

  /** The counts of a branch (of every branch the caller works at when none is named), newest first. */
  async list(ctx: TenantContext, branchId?: string): Promise<CountHeader[]> {
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    const review = await this.permissions.has(ctx, REVIEW);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const here = this.access.condition(stockCount.branchId, await this.access.within(tx, ctx, branchId));
      const rows = await this.headers(tx, ctx.orgId, and(eq(stockCount.orgId, ctx.orgId), here), 200);
      return rows.map((r) => ({ ...r, differences: review ? r.differences : null }));
    });
  }

  /** Start a count for a branch: of every item, or of one category. One count at a time in a branch. */
  async start(ctx: TenantContext, body: Body): Promise<CountView> {
    await this.permissions.require(ctx, MANAGE);
    const branchId = typeof body['branchId'] === 'string' ? body['branchId'] : '';
    const categoryId = body['categoryId'] === undefined || body['categoryId'] === null || body['categoryId'] === '' ? null : body['categoryId'];
    const name = typeof body['name'] === 'string' && body['name'].trim() ? body['name'].trim() : null;
    const errors: Array<{ field: string; message: string }> = [];
    if (!UUID.test(branchId)) errors.push({ field: 'branchId', message: 'Branch id (UUID) is required' });
    if (categoryId !== null && !(typeof categoryId === 'string' && UUID.test(categoryId))) errors.push({ field: 'categoryId', message: 'A category id (UUID), or nothing for every item' });
    if (name !== null && name.length > 80) errors.push({ field: 'name', message: 'Up to 80 characters' });
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    const id = await withTenant(this.handle.db, ctx, async (tx) => {
      // The caller works at this branch and it is open; closing it waits until this count has started, and then sees it.
      await this.access.forEntry(tx, ctx, branchId);
      if (categoryId !== null) {
        const [c] = await tx
          .select({ id: category.id })
          .from(category)
          .where(and(eq(category.id, categoryId as string), eq(category.orgId, ctx.orgId), isNull(category.deletedAt)));
        if (!c) throw new NotFoundException({ message: 'Category not found', code: 'CATEGORY_NOT_FOUND' });
      }
      // Counts are numbered 1, 2, 3 … in the shop: one at a time takes the next number.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stock-count:${ctx.orgId}`}, 0))`);
      const [open] = await tx
        .select({ id: stockCount.id, countNo: stockCount.countNo })
        .from(stockCount)
        .where(and(eq(stockCount.orgId, ctx.orgId), eq(stockCount.branchId, branchId), eq(stockCount.status, 'open')));
      if (open) throw new ConflictException({ message: `Count ${open.countNo} is still open in this branch: post or cancel it first`, code: 'COUNT_OPEN', countId: open.id, countNo: open.countNo });
      const loc = await this.inventory.defaultLocation(tx, ctx.orgId, branchId);
      const [last] = await tx
        .select({ n: sql<number>`coalesce(max(${stockCount.countNo}), 0)::int` })
        .from(stockCount)
        .where(eq(stockCount.orgId, ctx.orgId));
      const [row] = await tx
        .insert(stockCount)
        .values({ orgId: ctx.orgId, branchId, locationId: loc.id, countNo: (last?.n ?? 0) + 1, name, categoryId: categoryId as string | null, startedBy: ctx.userId })
        .returning({ id: stockCount.id, countNo: stockCount.countNo });
      await this.audit.record(tx, ctx, { entity: 'stock_count', entityId: row.id, action: 'start', after: { countNo: row.countNo, name, categoryId } });
      return row.id;
    });
    return this.sheet(ctx, id, {});
  }

  /**
   * One count with its sheet. While it is open the sheet lists every item the
   * count covers, counted or not; afterwards only what was written down. Who
   * may only count is shown no figure of the records.
   */
  get(ctx: TenantContext, id: string, query: { q?: string; show?: string; limit?: string }): Promise<CountView> {
    return this.sheet(ctx, id, query);
  }

  /** The sheet of a count: the items asked for, or the one item named by `onlyVariantId`. */
  private async sheet(ctx: TenantContext, id: string, query: { q?: string; show?: string; limit?: string }, onlyVariantId?: string): Promise<CountView> {
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
    const show: Show = (SHOW as readonly string[]).includes(query.show ?? '') ? (query.show as Show) : 'all';
    const q = (query.q ?? '').trim().replace(/[%_]/g, '');
    const limit = Math.min(Math.max(Number(query.limit) || 200, 1), 500);
    const [enter, review, post] = await Promise.all([this.permissions.has(ctx, ENTER), this.permissions.has(ctx, REVIEW), this.permissions.has(ctx, MANAGE)]);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [header] = await this.headers(tx, ctx.orgId, and(eq(stockCount.id, id), eq(stockCount.orgId, ctx.orgId)), 1);
      if (!header) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
      await this.access.require(tx, ctx, header.branchId);
      const [raw] = await tx.select({ locationId: stockCount.locationId, categoryId: stockCount.categoryId }).from(stockCount).where(eq(stockCount.id, id));
      const open = header.status === 'open';
      const lines = await this.lines(tx, ctx.orgId, id);

      // Which items the sheet shows.
      const lineOf = tx
        .select({ one: sql`1` })
        .from(stockCountLine)
        .where(and(eq(stockCountLine.countId, id), eq(stockCountLine.variantId, variant.id)));
      const hasLine = exists(lineOf);
      const differs = exists(
        tx
          .select({ one: sql`1` })
          .from(stockCountLine)
          .where(and(eq(stockCountLine.countId, id), eq(stockCountLine.variantId, variant.id), sql`${stockCountLine.countedQty} <> ${stockCountLine.bookQty}`)),
      );
      // An open count covers every item of its category that is still sold; a closed one, what was written down.
      const covered = open
        ? and(eq(variant.orgId, ctx.orgId), isNull(variant.deletedAt), isNull(product.deletedAt), raw.categoryId ? eq(product.categoryId, raw.categoryId) : undefined)
        : and(eq(variant.orgId, ctx.orgId), hasLine);
      const [{ n: inScope }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .where(covered);
      const shown = onlyVariantId
        ? and(covered, eq(variant.id, onlyVariantId))
        : and(
            covered,
            q ? or(ilike(product.name, `%${q}%`), ilike(product.nameTa, `%${q}%`), ilike(variant.sku, `${q}%`)) : undefined,
            show === 'counted' ? hasLine : show === 'uncounted' ? notExists(lineOf) : show === 'differences' && review ? differs : undefined,
          );
      const found = await tx
        .select({ variantId: variant.id, productId: product.id, name: product.name, nameTa: product.nameTa, sku: variant.sku, trackBatches: product.trackBatches, u: unit })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(shown)
        .orderBy(asc(product.name), asc(variant.sku))
        .limit(limit + 1);
      const rows = found.slice(0, limit);
      const figures = open ? await this.figures(tx, ctx.orgId, raw.locationId, rows.map((r) => r.variantId)) : null;

      const items: CountItemView[] = rows.map((r) => {
        const mine = lines.filter((l) => l.variantId === r.variantId);
        const decimals = r.u.decimals;
        const view = (part: CountPart, b: { batchId: string; batchNo: string; expiryDate: string | null } | null): CountPartView => {
          const line = mine.find((l) => l.part === part && l.batchId === (b?.batchId ?? null)) ?? null;
          const base: CountPartView = {
            part,
            batchId: b?.batchId ?? null,
            batchNo: b?.batchNo ?? null,
            expiryDate: b?.expiryDate ?? null,
            lineId: line?.id ?? null,
            countedQty: line?.countedQty ?? null,
            countedText: line ? formatQty(line.countedQty, decimals) : null,
            countedAt: line?.countedAt ?? null,
            countedBy: line?.countedBy ?? null,
            bookQty: null,
            bookText: null,
            difference: null,
            differenceText: null,
            movedSince: null,
            outdated: null,
          };
          if (!line || !review) return base;
          const difference = countDifference(line.countedQty, line.bookQty);
          const now = figures ? this.partOnHand(figures, r.variantId, part, b?.batchId ?? null) : null;
          return {
            ...base,
            bookQty: line.bookQty,
            bookText: formatQty(line.bookQty, decimals),
            difference,
            differenceText: formatQty(difference, decimals, true),
            movedSince: now === null ? null : Number((now - line.bookQty).toFixed(3)),
            outdated: figures ? countIsOutdated(line.correctionsSeen, this.correctionsOf(figures, r.variantId, part, b?.batchId ?? null)) : null,
          };
        };
        // While the count is open the sheet asks for every part there is to count: an item kept by batch
        // batch by batch (first-expiring first) and its stock without a batch, any other item as a whole.
        // Whatever was written down is shown as well, which is all a closed count shows.
        const asked = open && figures;
        const known = new Map<string, { batchId: string; batchNo: string; expiryDate: string | null; createdAt: Date | string }>();
        if (asked && r.trackBatches) for (const b of figures.batches.get(r.variantId) ?? []) if (b.onHand !== 0) known.set(b.batchId, b);
        for (const l of mine) if (l.part === 'batch' && l.batchId && !known.has(l.batchId)) known.set(l.batchId, { batchId: l.batchId, batchNo: l.batchNo ?? '', expiryDate: l.expiryDate, createdAt: l.countedAt });
        const parts: CountPartView[] = fefoOrder([...known.values()]).map((b) => view('batch', b));
        const loose = asked && r.trackBatches ? this.partOnHand(figures, r.variantId, 'none', null) : 0;
        if (loose !== 0 || mine.some((l) => l.part === 'none')) parts.push(view('none', null));
        if ((asked && !r.trackBatches) || mine.some((l) => l.part === 'item')) parts.push(view('item', null));
        return { variantId: r.variantId, productId: r.productId, name: r.name, nameTa: r.nameTa, sku: r.sku, unit: { code: r.u.code, name: r.u.name, nameTa: r.u.nameTa, decimals }, trackBatches: r.trackBatches, parts };
      });

      return {
        ...header,
        differences: review ? header.differences : null,
        can: { enter: open && (enter || post), review, post: open && post },
        progress: { items: inScope, itemsCounted: new Set(lines.map((l) => l.variantId)).size },
        summary: review ? summariseCount(lines) : null,
        items,
        more: found.length > limit,
      };
    });
  }

  /**
   * Write down what was found of one part of an item, or write it down again.
   * The line keeps what the records say of that part at this very moment,
   * taken under the same hold as any other stock entry, so the difference is
   * right however much is sold afterwards.
   */
  async setLine(ctx: TenantContext, id: string, body: Body): Promise<CountItemView> {
    if (!((await this.permissions.has(ctx, ENTER)) || (await this.permissions.has(ctx, MANAGE)))) throw new ForbiddenException(`Missing permission ${ENTER}`);
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
    const empty = (v: unknown) => v === undefined || v === null || v === '';
    const variantId = typeof body['variantId'] === 'string' ? body['variantId'] : '';
    const countedQty = empty(body['countedQty']) ? Number.NaN : Number(body['countedQty']);
    const batchIdRaw = empty(body['batchId']) ? null : body['batchId'];
    const arriving = empty(body['batch']) ? null : body['batch'];
    const errors: Array<{ field: string; message: string }> = [];
    if (!UUID.test(variantId)) errors.push({ field: 'variantId', message: 'Variant id (UUID) is required' });
    if (!Number.isFinite(countedQty) || countedQty < 0) errors.push({ field: 'countedQty', message: 'A number, zero or more' });
    if (batchIdRaw !== null && batchIdRaw !== NO_BATCH && !(typeof batchIdRaw === 'string' && UUID.test(batchIdRaw))) errors.push({ field: 'batchId', message: 'A batch id (UUID), or "none" for stock without a batch' });
    if (batchIdRaw !== null && arriving !== null) errors.push({ field: 'batch', message: 'Either batchId or batch, not both' });
    const details = arriving === null ? null : this.batchDetails(arriving, errors);
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    await withTenant(this.handle.db, ctx, async (tx) => {
      // The count first, then the item: the same order as posting, so a line and a posting wait for each other.
      const [c] = await tx
        .select({ id: stockCount.id, status: stockCount.status, branchId: stockCount.branchId, locationId: stockCount.locationId, categoryId: stockCount.categoryId, countNo: stockCount.countNo })
        .from(stockCount)
        .where(and(eq(stockCount.id, id), eq(stockCount.orgId, ctx.orgId)))
        .for('share');
      if (!c) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
      await this.access.require(tx, ctx, c.branchId);
      if (c.status !== 'open') throw new ConflictException({ message: `Count ${c.countNo} is ${c.status}: nothing more can be written on it`, code: 'COUNT_CLOSED', status: c.status });
      const [item] = await tx
        .select({ unitId: unit.id, decimals: unit.decimals, trackBatches: product.trackBatches, categoryId: product.categoryId })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(and(eq(variant.id, variantId), eq(variant.orgId, ctx.orgId), isNull(variant.deletedAt), isNull(product.deletedAt)));
      if (!item) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
      if (c.categoryId && item.categoryId !== c.categoryId) throw new BadRequestException({ message: 'This item is not part of this count', code: 'NOT_IN_COUNT' });
      if (!hasAtMostDecimals(countedQty, item.decimals)) {
        const message = item.decimals === 0 ? 'Whole numbers only for this unit' : `Up to ${item.decimals} decimals for this unit`;
        throw new BadRequestException({ message, code: 'COUNT_DECIMALS', decimals: item.decimals, errors: [{ field: 'countedQty', message }] });
      }
      // An item kept by batch is counted batch by batch; any other item as a whole, so that no stock is counted twice.
      if (item.trackBatches && batchIdRaw === null && details === null) {
        const message = 'This item is kept by batch: name the batch';
        throw new BadRequestException({ message, code: 'BATCH_REQUIRED', errors: [{ field: 'batchId', message }] });
      }
      if (!item.trackBatches && (batchIdRaw !== null || details !== null)) {
        const message = 'This item is not kept by batch: it is counted as a whole';
        throw new BadRequestException({ message, code: 'COUNT_WHOLE_ITEM', errors: [{ field: 'batchId', message }] });
      }

      const onHand = (await this.inventory.lockItems(tx, ctx.orgId, c.locationId, [variantId])).get(variantId) ?? 0;
      let part: CountPart = 'item';
      let batchId: string | null = null;
      if (typeof batchIdRaw === 'string' && batchIdRaw !== NO_BATCH) {
        const [known] = await tx
          .select({ id: batch.id })
          .from(batch)
          .where(and(eq(batch.id, batchIdRaw), eq(batch.orgId, ctx.orgId), eq(batch.variantId, variantId)));
        if (!known) throw new NotFoundException({ message: 'Batch not found for this item', code: 'BATCH_NOT_FOUND' });
        part = 'batch';
        batchId = known.id;
      } else if (details) {
        part = 'batch';
        batchId = await this.inventory.batchFor(tx, ctx.orgId, variantId, details, 'batch.expiryDate');
      } else if (batchIdRaw === NO_BATCH) {
        part = 'none';
      }
      const figures = await this.figures(tx, ctx.orgId, c.locationId, [variantId]);
      figures.onHand.set(variantId, onHand);
      const bookQty = this.partOnHand(figures, variantId, part, batchId);
      await tx
        .insert(stockCountLine)
        .values({
          orgId: ctx.orgId,
          countId: id,
          variantId,
          part,
          batchId,
          unitId: item.unitId,
          countedQty: countedQty.toFixed(3),
          bookQty: bookQty.toFixed(3),
          correctionsSeen: this.correctionsOf(figures, variantId, part, batchId),
          countedBy: ctx.userId,
          countedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [stockCountLine.countId, stockCountLine.variantId, stockCountLine.part, stockCountLine.batchId],
          set: { countedQty: countedQty.toFixed(3), bookQty: bookQty.toFixed(3), correctionsSeen: this.correctionsOf(figures, variantId, part, batchId), countedBy: ctx.userId, countedAt: new Date() },
        });
    });
    return this.item(ctx, id, variantId);
  }

  /** Take a line back while the count is open: the part is then not counted. */
  async removeLine(ctx: TenantContext, id: string, lineId: string): Promise<CountItemView> {
    if (!((await this.permissions.has(ctx, ENTER)) || (await this.permissions.has(ctx, MANAGE)))) throw new ForbiddenException(`Missing permission ${ENTER}`);
    if (!UUID.test(id) || !UUID.test(lineId)) throw new NotFoundException({ message: 'Count line not found', code: 'COUNT_LINE_NOT_FOUND' });
    const variantId = await withTenant(this.handle.db, ctx, async (tx) => {
      const [c] = await tx
        .select({ status: stockCount.status, countNo: stockCount.countNo, branchId: stockCount.branchId })
        .from(stockCount)
        .where(and(eq(stockCount.id, id), eq(stockCount.orgId, ctx.orgId)))
        .for('share');
      if (!c) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
      await this.access.require(tx, ctx, c.branchId);
      if (c.status !== 'open') throw new ConflictException({ message: `Count ${c.countNo} is ${c.status}: nothing more can be written on it`, code: 'COUNT_CLOSED', status: c.status });
      const [gone] = await tx
        .delete(stockCountLine)
        .where(and(eq(stockCountLine.id, lineId), eq(stockCountLine.countId, id), eq(stockCountLine.orgId, ctx.orgId)))
        .returning({ variantId: stockCountLine.variantId });
      if (!gone) throw new NotFoundException({ message: 'Count line not found', code: 'COUNT_LINE_NOT_FOUND' });
      return gone.variantId;
    });
    return this.item(ctx, id, variantId);
  }

  /**
   * Post the count (AC-INV-007): every difference becomes one row of the stock
   * ledger with the reason `count`, pointing at its line, and the count is
   * final. All of it or none of it. A part whose figure was corrected by hand
   * since it was counted has to be counted again first; so has an item the
   * differences would take below zero when the shop blocks negative stock.
   */
  async post(ctx: TenantContext, id: string): Promise<CountView> {
    await this.permissions.require(ctx, MANAGE);
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
    await withTenant(this.handle.db, ctx, async (tx) => {
      const c = await this.lockCount(tx, ctx, id);
      if (c.status !== 'open') throw new ConflictException({ message: `Count ${c.countNo} is already ${c.status}`, code: 'COUNT_CLOSED', status: c.status });
      const lines = await this.lines(tx, ctx.orgId, id);
      if (lines.length === 0) throw new ConflictException({ message: 'Nothing has been counted yet', code: 'COUNT_EMPTY' });
      const variantIds = [...new Set(lines.map((l) => l.variantId))];
      const held = await this.inventory.lockItems(tx, ctx.orgId, c.locationId, variantIds);
      const figures = await this.figures(tx, ctx.orgId, c.locationId, variantIds);
      const names = new Map(
        (
          await tx
            .select({ variantId: variant.id, name: product.name, nameTa: product.nameTa })
            .from(variant)
            .innerJoin(product, eq(product.id, variant.productId))
            .where(and(eq(variant.orgId, ctx.orgId), inArray(variant.id, variantIds)))
        ).map((r) => [r.variantId, r]),
      );
      const say = (l: { variantId: string; batchNo?: string | null; part?: CountPart }) => ({
        variantId: l.variantId,
        name: names.get(l.variantId)?.name ?? '',
        nameTa: names.get(l.variantId)?.nameTa ?? null,
        ...(l.part ? { part: l.part, batchNo: l.batchNo ?? null } : {}),
      });

      const outdated = lines.filter((l) => countIsOutdated(l.correctionsSeen, this.correctionsOf(figures, l.variantId, l.part, l.batchId)));
      if (outdated.length) {
        throw new ConflictException({
          message: 'Some figures were corrected by hand after they were counted: count those parts again',
          code: 'COUNT_OUTDATED',
          lines: outdated.map((l) => ({ lineId: l.id, ...say(l) })),
        });
      }
      if ((await this.settings.getIn(tx, ctx.orgId, 'inventory.negative_stock')) === 'block') {
        const below = belowZeroAfterPosting(lines, held);
        if (below.length) {
          throw new ConflictException({
            message: 'Posting would take stock below zero, and the negative-stock setting blocks it: count those items again',
            code: 'NEGATIVE_STOCK',
            items: below.map((b) => ({ ...say(b), onHand: b.onHand, after: b.after })),
          });
        }
      }

      let written = 0;
      for (const l of lines) {
        const difference = countDifference(l.countedQty, l.bookQty);
        if (difference === 0) continue;
        await this.inventory.post(tx, ctx, { branchId: c.branchId, locationId: c.locationId, variantId: l.variantId, unitId: l.unitId, delta: difference, reason: 'count', refType: 'stock_count_line', refId: l.id, batchId: l.batchId });
        written += 1;
      }
      await tx
        .update(stockCount)
        .set({ status: 'posted', closedBy: ctx.userId, closedAt: new Date() })
        .where(and(eq(stockCount.id, id), eq(stockCount.orgId, ctx.orgId)));
      const summary = summariseCount(lines);
      await this.audit.record(tx, ctx, {
        entity: 'stock_count',
        entityId: id,
        action: 'post',
        after: { countNo: c.countNo, counted: summary.counted, differences: summary.differences, written, valueMore: summary.valueMore, valueLess: summary.valueLess },
      });
    });
    return this.sheet(ctx, id, {});
  }

  /** Give a count up: nothing is posted, and it stays on record with the reason. */
  async cancel(ctx: TenantContext, id: string, body: Body): Promise<CountView> {
    await this.permissions.require(ctx, MANAGE);
    if (!UUID.test(id)) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
    const reason = typeof body['reason'] === 'string' ? body['reason'].trim() : '';
    if (reason.length < 3 || reason.length > 300) throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'reason', message: 'Say why, in 3 to 300 characters' }] });
    await withTenant(this.handle.db, ctx, async (tx) => {
      const c = await this.lockCount(tx, ctx, id);
      if (c.status !== 'open') throw new ConflictException({ message: `Count ${c.countNo} is already ${c.status}`, code: 'COUNT_CLOSED', status: c.status });
      await tx
        .update(stockCount)
        .set({ status: 'cancelled', closedBy: ctx.userId, closedAt: new Date(), closeReason: reason })
        .where(and(eq(stockCount.id, id), eq(stockCount.orgId, ctx.orgId)));
      await this.audit.record(tx, ctx, { entity: 'stock_count', entityId: id, action: 'cancel', reason, after: { countNo: c.countNo } });
    });
    return this.sheet(ctx, id, {});
  }

  // ---- helpers -------------------------------------------------------------------------

  /** One item of a count as the sheet shows it, after a line of it changed. */
  private async item(ctx: TenantContext, id: string, variantId: string): Promise<CountItemView> {
    const [found] = (await this.sheet(ctx, id, {}, variantId)).items;
    if (!found) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
    return found;
  }

  /** Holds the count for posting or cancelling; refused for a caller who does not work at its branch. */
  private async lockCount(tx: Tx, ctx: TenantContext, id: string) {
    const [row] = await tx
      .select({ id: stockCount.id, status: stockCount.status, countNo: stockCount.countNo, branchId: stockCount.branchId, locationId: stockCount.locationId })
      .from(stockCount)
      .where(and(eq(stockCount.id, id), eq(stockCount.orgId, ctx.orgId)))
      .for('update');
    if (!row) throw new NotFoundException({ message: 'Stock count not found', code: 'COUNT_NOT_FOUND' });
    await this.access.require(tx, ctx, row.branchId);
    return row;
  }

  private async headers(tx: Tx, orgId: string, where: ReturnType<typeof and>, limit: number): Promise<Array<CountHeader & { differences: number }>> {
    const starter = sql<string | null>`(SELECT u.name FROM core."user" u WHERE u.id = ${stockCount.startedBy})`;
    const closer = sql<string | null>`(SELECT u.name FROM core."user" u WHERE u.id = ${stockCount.closedBy})`;
    const rows = await tx
      .select({
        c: stockCount,
        categoryName: category.name,
        categoryNameTa: category.nameTa,
        startedBy: starter,
        closedBy: closer,
        counted: sql<number>`(SELECT count(*)::int FROM inventory.stock_count_line l WHERE l.count_id = ${stockCount.id})`,
        differences: sql<number>`(SELECT count(*)::int FROM inventory.stock_count_line l WHERE l.count_id = ${stockCount.id} AND l.counted_qty <> l.book_qty)`,
      })
      .from(stockCount)
      .leftJoin(category, eq(category.id, stockCount.categoryId))
      .where(where)
      .orderBy(desc(stockCount.startedAt), desc(stockCount.id))
      .limit(limit);
    void orgId;
    return rows.map(({ c, categoryName, categoryNameTa, startedBy, closedBy, counted, differences }) => ({
      id: c.id,
      countNo: c.countNo,
      name: c.name,
      category: c.categoryId ? { id: c.categoryId, name: categoryName ?? '', nameTa: categoryNameTa } : null,
      branchId: c.branchId,
      status: c.status as CountStatus,
      startedAt: c.startedAt,
      startedBy,
      closedAt: c.closedAt,
      closedBy,
      closeReason: c.closeReason,
      counted,
      differences,
    }));
  }

  private async lines(tx: Tx, orgId: string, id: string): Promise<LineRow[]> {
    const rows = await tx
      .select({ l: stockCountLine, batchNo: batch.batchNo, expiryDate: batch.expiryDate, countedBy: user.name, costPrice: variant.costPrice })
      .from(stockCountLine)
      .innerJoin(variant, eq(variant.id, stockCountLine.variantId))
      .leftJoin(batch, eq(batch.id, stockCountLine.batchId))
      .leftJoin(user, eq(user.id, stockCountLine.countedBy))
      .where(and(eq(stockCountLine.countId, id), eq(stockCountLine.orgId, orgId)))
      .orderBy(asc(stockCountLine.variantId), asc(stockCountLine.id));
    return rows.map(({ l, batchNo, expiryDate, countedBy, costPrice }) => ({
      id: l.id,
      variantId: l.variantId,
      part: l.part as CountPart,
      batchId: l.batchId,
      batchNo,
      expiryDate,
      unitId: l.unitId,
      countedQty: Number(l.countedQty),
      bookQty: Number(l.bookQty),
      correctionsSeen: l.correctionsSeen,
      countedAt: l.countedAt,
      countedBy,
      costPrice: num(costPrice),
    }));
  }

  /** What the records hold of these items at a location now: on-hand, batches, and corrections by hand so far. */
  private async figures(tx: Tx, orgId: string, locationId: string, variantIds: readonly string[]): Promise<Figures> {
    const out: Figures = { onHand: new Map(), batches: new Map(), corrections: new Map() };
    if (variantIds.length === 0) return out;
    const ids = [...new Set(variantIds)];
    const snapshots = await tx
      .select({ variantId: stockSnapshot.variantId, qty: stockSnapshot.qtyOnHand })
      .from(stockSnapshot)
      .where(and(eq(stockSnapshot.orgId, orgId), eq(stockSnapshot.locationId, locationId), inArray(stockSnapshot.variantId, ids)));
    for (const s of snapshots) out.onHand.set(s.variantId, Number(s.qty));
    const split = await tx
      .select({ variantId: batchStock.variantId, batchId: batch.id, batchNo: batch.batchNo, expiryDate: batch.expiryDate, createdAt: batch.createdAt, qty: batchStock.qtyOnHand })
      .from(batchStock)
      .innerJoin(batch, eq(batch.id, batchStock.batchId))
      .where(and(eq(batchStock.orgId, orgId), eq(batchStock.locationId, locationId), inArray(batchStock.variantId, ids)));
    for (const b of split) {
      const list = out.batches.get(b.variantId) ?? [];
      list.push({ batchId: b.batchId, batchNo: b.batchNo, expiryDate: b.expiryDate, createdAt: b.createdAt, onHand: Number(b.qty) });
      out.batches.set(b.variantId, list);
    }
    // The same rule as `outdatesCount`: a correction by hand, or a purchase taken back as entered by mistake;
    // never a row written by a transfer (what was short on arrival is wastage that the receipt itself brought in).
    const corrected = await tx
      .select({ variantId: stockMovement.variantId, batchId: stockMovement.batchId, n: sql<number>`count(*)::int` })
      .from(stockMovement)
      .where(
        and(
          eq(stockMovement.orgId, orgId),
          eq(stockMovement.locationId, locationId),
          inArray(stockMovement.variantId, ids),
          or(inArray(stockMovement.reason, [...CORRECTION_REASONS]), and(eq(stockMovement.reason, 'purchase'), sql`${stockMovement.qtyDelta} < 0`)),
          sql`${stockMovement.refType} IS DISTINCT FROM 'transfer_line'`,
        ),
      )
      .groupBy(stockMovement.variantId, stockMovement.batchId);
    for (const c of corrected) out.corrections.set(`${c.variantId}:${c.batchId ?? ''}`, c.n);
    return out;
  }

  /** What the records show of one part: a batch, the stock without a batch, or the item as a whole. */
  private partOnHand(f: Figures, variantId: string, part: CountPart, batchId: string | null): number {
    const onHand = f.onHand.get(variantId) ?? 0;
    const batches = f.batches.get(variantId) ?? [];
    if (part === 'item') return onHand;
    if (part === 'batch') return batches.find((b) => b.batchId === batchId)?.onHand ?? 0;
    return withoutBatch(
      onHand,
      batches.map((b) => b.onHand),
    );
  }

  /** How many corrections by hand the ledger holds for one part. */
  private correctionsOf(f: Figures, variantId: string, part: CountPart, batchId: string | null): number {
    if (part === 'batch') return f.corrections.get(`${variantId}:${batchId ?? ''}`) ?? 0;
    if (part === 'none') return f.corrections.get(`${variantId}:`) ?? 0;
    let total = 0;
    for (const [key, n] of f.corrections) if (key.startsWith(`${variantId}:`)) total += n;
    return total;
  }

  /** A batch found on the shelf that the records do not know: its number and, if known, its dates. */
  private batchDetails(raw: unknown, errors: Array<{ field: string; message: string }>): BatchDetails | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      errors.push({ field: 'batch', message: 'An object with batchNo and, if known, expiryDate and mfgDate' });
      return null;
    }
    const r = raw as Body;
    const empty = (v: unknown) => v === undefined || v === null || v === '';
    const batchNo = typeof r['batchNo'] === 'string' ? r['batchNo'].trim() : '';
    if (batchNo.length < 1 || batchNo.length > 40) errors.push({ field: 'batch.batchNo', message: '1 to 40 characters' });
    const expiryDate = empty(r['expiryDate']) ? null : r['expiryDate'];
    const mfgDate = empty(r['mfgDate']) ? null : r['mfgDate'];
    if (expiryDate !== null && !isCalendarDay(expiryDate)) errors.push({ field: 'batch.expiryDate', message: 'YYYY-MM-DD' });
    if (mfgDate !== null && !isCalendarDay(mfgDate)) errors.push({ field: 'batch.mfgDate', message: 'YYYY-MM-DD' });
    if (isCalendarDay(expiryDate) && isCalendarDay(mfgDate) && expiryDate < mfgDate) errors.push({ field: 'batch.expiryDate', message: 'Before the date of manufacture' });
    if (isCalendarDay(mfgDate) && mfgDate > todayInIndia()) errors.push({ field: 'batch.mfgDate', message: 'Today or earlier' });
    return { batchNo, expiryDate: expiryDate as string | null, mfgDate: mfgDate as string | null, mrp: null, costPrice: null };
  }
}
