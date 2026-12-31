import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { product, unit, variant } from '@webshopify-one/catalogue';
import { user, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import {
  MANUAL_REASONS,
  addDays,
  batch,
  batchStock,
  expiryState,
  fefoOrder,
  formatQty,
  hasAtMostDecimals,
  isCalendarDay,
  location,
  planAdjustment,
  planFefo,
  stockCount,
  stockCountLine,
  stockMovement,
  stockSnapshot,
  todayInIndia,
  transfer,
  transferLine,
  withoutBatch,
  type ExpiryState,
  type ManualReason,
} from '@webshopify-one/inventory';
import { and, asc, desc, eq, gt, ilike, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { SettingsService } from '../settings/settings.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** In `batchId`: the part of an item's stock that belongs to no batch. */
const NO_BATCH = 'none';
const num = (v: string | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const rupees = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

interface UnitView {
  code: string;
  name: string;
  nameTa: string | null;
  decimals: number;
}

export interface LevelRow {
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: UnitView;
  onHand: number;
  onHandText: string;
  reorderLevel: number | null;
  low: boolean;
  negative: boolean;
  lastMovementAt: Date | null;
  /** The shop keeps this item by batch: every entry names its batch. */
  trackBatches: boolean;
  /** Batches of the item that show stock here. */
  batches: number;
  /** Of the on-hand, what sits in batches past their date, and in batches near it. */
  expiredOnHand: number;
  expiringOnHand: number;
  /** Sent from another branch and not yet received here: in no branch's on-hand until it arrives (AC-INV-010). */
  incoming: number;
  incomingText: string;
}

/** A stock change to write: where, which item, by how much, why, and what it refers to. */
export interface StockPosting {
  branchId: string;
  locationId: string;
  variantId: string;
  unitId: string;
  /** Positive brings stock in, negative takes it out. Three decimals at most. */
  delta: number;
  reason: (typeof stockMovement.$inferInsert)['reason'];
  refType: string;
  refId?: string | null;
  batchId?: string | null;
  /** What one unit cost; left out, the batch's or else the item's cost price of now is written. */
  costPrice?: number | null;
  note?: string | null;
}

export interface MovementRow {
  id: string;
  reason: string;
  qtyDelta: number;
  qtyText: string;
  note: string | null;
  refType: string | null;
  batchId: string | null;
  batchNo: string | null;
  /** The number of the stock count this row was posted by, when it was (ADR-018). */
  countNo: number | null;
  /** The number of the transfer this row belongs to, when it does (ADR-020). */
  transferNo: string | null;
  by: string | null;
  createdAt: Date;
}

export interface BatchRow {
  batchId: string;
  batchNo: string;
  mfgDate: string | null;
  expiryDate: string | null;
  mrp: number | null;
  costPrice: number | null;
  onHand: number;
  onHandText: string;
  state: ExpiryState;
  /** Days to the expiry date: 0 on the day, negative once it has passed, null without a date. */
  daysLeft: number | null;
}

/** One item's stock divided by batch, first-expiring first, and where a quantity should come from. */
export interface BatchesView {
  variantId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: UnitView;
  trackBatches: boolean;
  today: string;
  alertDays: number;
  onHand: number;
  onHandText: string;
  /** What the item holds beyond its batches; below zero when more has left than the batches account for. */
  withoutBatch: number;
  withoutBatchText: string;
  batches: BatchRow[];
  plan?: {
    qty: number;
    take: Array<{ batchId: string; batchNo: string; expiryDate: string | null; qty: number; qtyText: string }>;
    fromWithoutBatch: number;
    short: number;
    /** Past their date and still showing stock: to be taken off the shelf, never to be sold. */
    expired: Array<{ batchId: string; batchNo: string; expiryDate: string | null; daysLeft: number | null; onHand: number; onHandText: string }>;
  };
}

export interface ExpiryRow {
  batchId: string;
  batchNo: string;
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: UnitView;
  mfgDate: string | null;
  expiryDate: string;
  daysLeft: number;
  state: 'expired' | 'expiring';
  onHand: number;
  onHandText: string;
  costPrice: number | null;
  /** On-hand at what the batch cost; null when the cost is not known. */
  value: number | null;
}

export interface ExpiryView {
  today: string;
  /** The shop's setting. */
  alertDays: number;
  /** How far ahead this list looks. */
  withinDays: number;
  expired: { batches: number; value: number; unvalued: number };
  expiring: { batches: number; value: number; unvalued: number };
  rows: ExpiryRow[];
}

/** The details a batch is recorded with when it first arrives. */
export interface BatchDetails {
  batchNo: string;
  expiryDate: string | null;
  mfgDate: string | null;
  mrp: number | null;
  costPrice: number | null;
}

@Injectable()
export class InventoryService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly access: BranchAccessService,
  ) {}

  /** On-hand per sellable item at a branch (every branch the caller works at when none given), with low and negative flags. */
  async levels(ctx: TenantContext, branchId: string | undefined, query: string | undefined, onlyLow = false, onlyNegative = false): Promise<LevelRow[]> {
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    const q = (query ?? '').trim().replace(/[%_]/g, '');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const allowed = await this.access.within(tx, ctx, branchId);
      const here = this.access.condition(location.branchId, allowed);
      const onHand = sql<string>`coalesce(sum(${stockSnapshot.qtyOnHand}), 0)`;
      const rows = await tx
        .select({
          variantId: variant.id,
          productId: product.id,
          name: product.name,
          nameTa: product.nameTa,
          sku: variant.sku,
          trackBatches: product.trackBatches,
          unitCode: unit.code,
          unitName: unit.name,
          unitNameTa: unit.nameTa,
          decimals: unit.decimals,
          reorderLevel: variant.reorderLevel,
          onHand,
          lastMovementAt: sql<Date | null>`max(${stockSnapshot.asOf})`,
        })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .leftJoin(location, and(eq(location.orgId, ctx.orgId), here))
        .leftJoin(stockSnapshot, and(eq(stockSnapshot.variantId, variant.id), eq(stockSnapshot.locationId, location.id)))
        .where(
          and(
            eq(variant.orgId, ctx.orgId),
            isNull(variant.deletedAt),
            isNull(product.deletedAt),
            q ? or(ilike(product.name, `%${q}%`), ilike(product.nameTa, `%${q}%`), ilike(variant.sku, `${q}%`)) : undefined,
          ),
        )
        .groupBy(variant.id, product.id, unit.id)
        .orderBy(asc(product.name));

      // What each item holds in batches past their date or near it.
      const today = todayInIndia();
      const soon = addDays(today, await this.alertDays(tx, ctx.orgId));
      const dated = await tx
        .select({
          variantId: batchStock.variantId,
          batches: sql<number>`(count(distinct ${batchStock.batchId}))::int`,
          expired: sql<string>`coalesce(sum(${batchStock.qtyOnHand}) filter (where ${batch.expiryDate} < ${today}::date and ${batchStock.qtyOnHand} > 0), 0)`,
          expiring: sql<string>`coalesce(sum(${batchStock.qtyOnHand}) filter (where ${batch.expiryDate} >= ${today}::date and ${batch.expiryDate} <= ${soon}::date and ${batchStock.qtyOnHand} > 0), 0)`,
        })
        .from(batchStock)
        .innerJoin(batch, eq(batch.id, batchStock.batchId))
        .innerJoin(location, eq(location.id, batchStock.locationId))
        .where(and(eq(batchStock.orgId, ctx.orgId), ne(batchStock.qtyOnHand, '0'), here))
        .groupBy(batchStock.variantId);
      const byItem = new Map(dated.map((d) => [d.variantId, d]));

      // What other branches have sent here and nobody has received yet.
      const onItsWay = await tx
        .select({ variantId: transferLine.variantId, qty: sql<string>`sum(${transferLine.qtySent})` })
        .from(transferLine)
        .innerJoin(transfer, eq(transfer.id, transferLine.transferId))
        .where(and(eq(transfer.orgId, ctx.orgId), eq(transfer.status, 'in_transit'), this.access.condition(transfer.toBranchId, allowed)))
        .groupBy(transferLine.variantId);
      const incoming = new Map(onItsWay.map((r) => [r.variantId, Number(r.qty)]));

      return rows
        .map((r) => {
          const on = Number(r.onHand);
          const reorder = r.reorderLevel === null ? null : Number(r.reorderLevel);
          const split = byItem.get(r.variantId);
          return {
            variantId: r.variantId,
            productId: r.productId,
            name: r.name,
            nameTa: r.nameTa,
            sku: r.sku,
            unit: { code: r.unitCode, name: r.unitName, nameTa: r.unitNameTa, decimals: r.decimals },
            onHand: on,
            onHandText: formatQty(on, r.decimals),
            reorderLevel: reorder,
            low: reorder !== null && on <= reorder,
            negative: on < 0,
            lastMovementAt: r.lastMovementAt ? new Date(r.lastMovementAt) : null,
            trackBatches: r.trackBatches,
            batches: split?.batches ?? 0,
            expiredOnHand: Number(split?.expired ?? 0),
            expiringOnHand: Number(split?.expiring ?? 0),
            incoming: incoming.get(r.variantId) ?? 0,
            incomingText: formatQty(incoming.get(r.variantId) ?? 0, r.decimals),
          };
        })
        .filter((r) => (!onlyLow || r.low) && (!onlyNegative || r.negative));
    });
  }

  /** The ledger of one item, newest first; of one of its batches when `batchId` is given. */
  async movements(ctx: TenantContext, variantId: string, branchId: string | undefined, limit = 50, batchId?: string): Promise<MovementRow[]> {
    if (!UUID.test(variantId)) throw new BadRequestException('variantId must be a UUID');
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    if (batchId && !UUID.test(batchId)) throw new BadRequestException('batchId must be a UUID');
    const take = Math.min(Math.max(Number(limit) || 50, 1), 500);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const here = this.access.condition(stockMovement.branchId, await this.access.within(tx, ctx, branchId));
      const rows = await tx
        .select({ m: stockMovement, by: user.name, decimals: unit.decimals, batchNo: batch.batchNo, countNo: stockCount.countNo, transferNo: transfer.docNo })
        .from(stockMovement)
        .innerJoin(unit, eq(unit.id, stockMovement.unitId))
        .leftJoin(user, eq(user.id, stockMovement.createdBy))
        .leftJoin(batch, eq(batch.id, stockMovement.batchId))
        .leftJoin(stockCountLine, and(eq(stockMovement.refType, 'stock_count_line'), eq(stockCountLine.id, stockMovement.refId)))
        .leftJoin(stockCount, eq(stockCount.id, stockCountLine.countId))
        .leftJoin(transferLine, and(eq(stockMovement.refType, 'transfer_line'), eq(transferLine.id, stockMovement.refId)))
        .leftJoin(transfer, eq(transfer.id, transferLine.transferId))
        .where(
          and(
            eq(stockMovement.orgId, ctx.orgId),
            eq(stockMovement.variantId, variantId),
            here,
            batchId ? eq(stockMovement.batchId, batchId) : undefined,
          ),
        )
        // Rows written in one step carry the same time: their ids, which grow with time, keep the order steady.
        .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
        .limit(take);
      return rows.map(({ m, by, decimals, batchNo, countNo, transferNo }) => ({
        id: m.id,
        reason: m.reason,
        qtyDelta: Number(m.qtyDelta),
        qtyText: formatQty(Number(m.qtyDelta), decimals, true),
        note: m.note,
        refType: m.refType,
        batchId: m.batchId,
        batchNo,
        countNo,
        transferNo,
        by,
        createdAt: m.createdAt,
      }));
    });
  }

  /**
   * One item's stock divided by batch, first-expiring first (AC-INV-004), with
   * what it holds beyond its batches. With `qty`, also where that quantity
   * should come from: batches past their date are never suggested and are
   * listed apart. The counter works out the same answer by itself when it has
   * no connection, with the same rules (`planFefo`).
   */
  async batches(ctx: TenantContext, variantId: string, branchId: string | undefined, qtyRaw?: string): Promise<BatchesView> {
    if (!UUID.test(variantId)) throw new BadRequestException('variantId must be a UUID');
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const allowed = await this.access.within(tx, ctx, branchId);
      const [item] = await tx
        .select({ name: product.name, nameTa: product.nameTa, sku: variant.sku, trackBatches: product.trackBatches, u: unit })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(and(eq(variant.id, variantId), eq(variant.orgId, ctx.orgId), isNull(variant.deletedAt)));
      if (!item) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
      const decimals = item.u.decimals;
      const qty = qtyRaw === undefined || qtyRaw === '' ? null : Number(qtyRaw);
      if (qty !== null && (!Number.isFinite(qty) || qty <= 0 || !hasAtMostDecimals(qty, decimals))) {
        throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'qty', message: decimals === 0 ? 'A whole number, more than zero' : `More than zero, up to ${decimals} decimals` }] });
      }

      const here = and(eq(location.orgId, ctx.orgId), this.access.condition(location.branchId, allowed));
      const [total] = await tx
        .select({ qty: sql<string>`coalesce(sum(${stockSnapshot.qtyOnHand}), 0)` })
        .from(stockSnapshot)
        .innerJoin(location, eq(location.id, stockSnapshot.locationId))
        .where(and(eq(stockSnapshot.orgId, ctx.orgId), eq(stockSnapshot.variantId, variantId), here));
      const figure = sql<string>`sum(${batchStock.qtyOnHand})`;
      const rows = await tx
        .select({ b: batch, qty: figure })
        .from(batchStock)
        .innerJoin(batch, eq(batch.id, batchStock.batchId))
        .innerJoin(location, eq(location.id, batchStock.locationId))
        .where(and(eq(batchStock.orgId, ctx.orgId), eq(batchStock.variantId, variantId), here))
        .groupBy(batch.id)
        .having(sql`${figure} <> 0`);

      const today = todayInIndia();
      const alertDays = await this.alertDays(tx, ctx.orgId);
      const onHand = Number(total?.qty ?? 0);
      const ordered = fefoOrder(rows.map((r) => ({ batchId: r.b.id, expiryDate: r.b.expiryDate, createdAt: r.b.createdAt, onHand: Number(r.qty), b: r.b })));
      const batches: BatchRow[] = ordered.map(({ b, onHand: figureOf }) => ({
        batchId: b.id,
        batchNo: b.batchNo,
        mfgDate: b.mfgDate,
        expiryDate: b.expiryDate,
        mrp: num(b.mrp),
        costPrice: num(b.costPrice),
        onHand: figureOf,
        onHandText: formatQty(figureOf, decimals),
        ...expiryState(b.expiryDate, today, alertDays),
      }));
      const loose = withoutBatch(
        onHand,
        batches.map((b) => b.onHand),
      );
      const view: BatchesView = {
        variantId,
        name: item.name,
        nameTa: item.nameTa,
        sku: item.sku,
        unit: { code: item.u.code, name: item.u.name, nameTa: item.u.nameTa, decimals },
        trackBatches: item.trackBatches,
        today,
        alertDays,
        onHand,
        onHandText: formatQty(onHand, decimals),
        withoutBatch: loose,
        withoutBatchText: formatQty(loose, decimals),
        batches,
      };
      if (qty !== null) {
        const plan = planFefo({ batches: ordered, withoutBatch: loose, qty, today });
        const of = (batchId: string) => batches.find((b) => b.batchId === batchId) as BatchRow;
        view.plan = {
          qty,
          take: plan.take.map((t) => ({ batchId: t.batchId, batchNo: of(t.batchId).batchNo, expiryDate: of(t.batchId).expiryDate, qty: t.qty, qtyText: formatQty(t.qty, decimals) })),
          fromWithoutBatch: plan.fromWithoutBatch,
          short: plan.short,
          expired: plan.expired.map((e) => ({ batchId: e.batchId, batchNo: of(e.batchId).batchNo, expiryDate: of(e.batchId).expiryDate, daysLeft: of(e.batchId).daysLeft, onHand: e.onHand, onHandText: formatQty(e.onHand, decimals) })),
        };
      }
      return view;
    });
  }

  /**
   * Batches that still show stock and are past their date or near it, the
   * earliest first. `withinDays` is how far ahead to look; without it, the
   * shop's own setting.
   */
  async expiry(ctx: TenantContext, branchId: string | undefined, withinDaysRaw?: string): Promise<ExpiryView> {
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    const asked = withinDaysRaw === undefined || withinDaysRaw === '' ? null : Number(withinDaysRaw);
    if (asked !== null && (!Number.isInteger(asked) || asked < 0 || asked > 730)) {
      throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'withinDays', message: 'A whole number of days from 0 to 730' }] });
    }
    return withTenant(this.handle.db, ctx, async (tx) => {
      const here = this.access.condition(location.branchId, await this.access.within(tx, ctx, branchId));
      const today = todayInIndia();
      const alertDays = await this.alertDays(tx, ctx.orgId);
      const withinDays = asked ?? alertDays;
      const figure = sql<string>`sum(${batchStock.qtyOnHand})`;
      const rows = await tx
        .select({ b: batch, qty: figure, productId: product.id, name: product.name, nameTa: product.nameTa, sku: variant.sku, u: unit })
        .from(batchStock)
        .innerJoin(batch, eq(batch.id, batchStock.batchId))
        .innerJoin(location, eq(location.id, batchStock.locationId))
        .innerJoin(variant, eq(variant.id, batchStock.variantId))
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(
          and(
            eq(batchStock.orgId, ctx.orgId),
            isNotNull(batch.expiryDate),
            lte(batch.expiryDate, addDays(today, withinDays)),
            isNull(variant.deletedAt),
            isNull(product.deletedAt),
            here,
          ),
        )
        .groupBy(batch.id, product.id, variant.id, unit.id)
        .having(gt(figure, '0'))
        .orderBy(asc(batch.expiryDate), asc(product.name), asc(batch.batchNo));

      const view: ExpiryView = { today, alertDays, withinDays, expired: { batches: 0, value: 0, unvalued: 0 }, expiring: { batches: 0, value: 0, unvalued: 0 }, rows: [] };
      for (const r of rows) {
        const onHand = Number(r.qty);
        const expiryDate = r.b.expiryDate as string;
        const { state, daysLeft } = expiryState(expiryDate, today, withinDays);
        const costPrice = num(r.b.costPrice);
        const value = costPrice === null ? null : rupees(onHand * costPrice);
        const side = state === 'expired' ? view.expired : view.expiring;
        side.batches += 1;
        if (value === null) side.unvalued += 1;
        else side.value = rupees(side.value + value);
        view.rows.push({
          batchId: r.b.id,
          batchNo: r.b.batchNo,
          variantId: r.b.variantId,
          productId: r.productId,
          name: r.name,
          nameTa: r.nameTa,
          sku: r.sku,
          unit: { code: r.u.code, name: r.u.name, nameTa: r.u.nameTa, decimals: r.u.decimals },
          mfgDate: r.b.mfgDate,
          expiryDate,
          daysLeft: daysLeft as number,
          state: state === 'expired' ? 'expired' : 'expiring',
          onHand,
          onHandText: formatQty(onHand, r.u.decimals),
          costPrice,
          value,
        });
      }
      return view;
    });
  }

  /**
   * A manual stock entry: opening stock, a signed adjustment, wastage, or a
   * count that sets the on-hand. Writes the ledger row and the figures in one
   * transaction, honours the negative-stock setting, and audits the change.
   *
   * The entry may name a batch of the item: `batchId`, or `batch` with the
   * number and dates of one that arrives now. It then applies to that batch,
   * and a count sets the batch's own figure. `batchId: "none"` means the stock
   * that belongs to no batch. An item the shop keeps by batch needs one of the
   * three on every entry, and a real batch for opening stock.
   *
   * `expectedOnHand` is the figure the person was looking at when they decided
   * (of the batch, of the stock without a batch, or of the item, whichever the
   * entry is about). When the records have moved on since, the entry is refused
   * (`STOCK_CHANGED`) instead of being applied to a figure nobody saw: two
   * people writing off the same expired batch at once do it once.
   */
  async adjust(ctx: TenantContext, body: Record<string, unknown>) {
    await this.permissions.require(ctx, 'inventory.stock.adjust');
    const empty = (v: unknown) => v === undefined || v === null || v === '';
    const branchId = typeof body['branchId'] === 'string' ? body['branchId'] : '';
    const variantId = typeof body['variantId'] === 'string' ? body['variantId'] : '';
    const reason = body['reason'];
    const quantity = Number(body['quantity']);
    const note = typeof body['note'] === 'string' && body['note'].trim() ? body['note'].trim().slice(0, 300) : null;
    const costPrice = empty(body['costPrice']) ? null : Number(body['costPrice']);
    const batchIdRaw = empty(body['batchId']) ? null : body['batchId'];
    const arriving = empty(body['batch']) ? null : body['batch'];
    const expected = empty(body['expectedOnHand']) ? null : Number(body['expectedOnHand']);
    const errors: Array<{ field: string; message: string }> = [];
    if (!UUID.test(branchId)) errors.push({ field: 'branchId', message: 'Branch id (UUID) is required' });
    if (!UUID.test(variantId)) errors.push({ field: 'variantId', message: 'Variant id (UUID) is required' });
    if (!MANUAL_REASONS.includes(reason as ManualReason)) errors.push({ field: 'reason', message: `One of ${MANUAL_REASONS.join(', ')}` });
    if (!Number.isFinite(quantity)) errors.push({ field: 'quantity', message: 'A number' });
    if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) errors.push({ field: 'costPrice', message: 'Rupees, zero or more' });
    if (batchIdRaw !== null && batchIdRaw !== NO_BATCH && !(typeof batchIdRaw === 'string' && UUID.test(batchIdRaw))) errors.push({ field: 'batchId', message: 'A batch id (UUID), or "none" for stock without a batch' });
    if (batchIdRaw !== null && arriving !== null) errors.push({ field: 'batch', message: 'Either batchId or batch, not both' });
    if (expected !== null && !Number.isFinite(expected)) errors.push({ field: 'expectedOnHand', message: 'A number: the on-hand figure the entry was decided on' });
    const details = arriving === null ? null : this.batchDetails(arriving, costPrice, errors);
    // A batch that is first heard of in this entry has to be coming in or being counted.
    if (details && !(reason === 'opening' || reason === 'count' || (reason === 'adjustment' && quantity > 0))) {
      errors.push({ field: 'batch', message: 'A batch is recorded when it comes in or is counted; to take stock out, name an existing batch' });
    }
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    return withTenant(this.handle.db, ctx, async (tx) => {
      // The caller works at this branch and it is open; it stays so until this entry is written.
      await this.access.forEntry(tx, ctx, branchId);
      const [item] = await tx
        .select({ variantId: variant.id, unitId: unit.id, decimals: unit.decimals, name: product.name, sku: variant.sku, trackBatches: product.trackBatches })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(and(eq(variant.id, variantId), eq(variant.orgId, ctx.orgId), isNull(variant.deletedAt)));
      if (!item) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
      // Kept by batch: no entry without saying which part, and new stock always belongs to a batch.
      const unnamed = batchIdRaw === null && details === null;
      if (item.trackBatches && (unnamed || (batchIdRaw === NO_BATCH && reason === 'opening'))) {
        const message = 'This item is kept by batch: name the batch';
        throw new BadRequestException({ message, code: 'BATCH_REQUIRED', errors: [{ field: 'batchId', message }] });
      }

      const loc = await this.defaultLocation(tx, ctx.orgId, branchId);
      // Held until this entry is written: a count or a block on negative stock is decided on this very figure.
      // The item's batches are only ever changed under this same hold, so their figures are steady too.
      const onHand = (await this.lockItems(tx, ctx.orgId, loc.id, [variantId])).get(variantId) ?? 0;

      // Which part of the item's stock the entry is about.
      let batchId: string | null = null;
      if (typeof batchIdRaw === 'string' && batchIdRaw !== NO_BATCH) {
        const [known] = await tx
          .select({ id: batch.id })
          .from(batch)
          .where(and(eq(batch.id, batchIdRaw), eq(batch.orgId, ctx.orgId), eq(batch.variantId, variantId)));
        if (!known) throw new NotFoundException({ message: 'Batch not found for this item', code: 'BATCH_NOT_FOUND' });
        batchId = known.id;
      } else if (details) {
        batchId = await this.batchFor(tx, ctx.orgId, variantId, details, 'batch.expiryDate');
      }
      const figures = await tx
        .select({ batchId: batchStock.batchId, qty: batchStock.qtyOnHand })
        .from(batchStock)
        .where(and(eq(batchStock.orgId, ctx.orgId), eq(batchStock.locationId, loc.id), eq(batchStock.variantId, variantId)));
      const partOnHand =
        batchId !== null
          ? Number(figures.find((f) => f.batchId === batchId)?.qty ?? 0)
          : batchIdRaw === NO_BATCH
            ? withoutBatch(
                onHand,
                figures.map((f) => Number(f.qty)),
              )
            : onHand;

      if (expected !== null && Number(expected.toFixed(3)) !== Number(partOnHand.toFixed(3))) {
        throw new ConflictException({ message: 'The stock has changed since this entry was decided on', code: 'STOCK_CHANGED', onHand: partOnHand, onHandText: formatQty(partOnHand, item.decimals) });
      }

      const plan = planAdjustment({ reason: reason as ManualReason, quantity, onHand: partOnHand, decimals: item.decimals });
      if ('error' in plan) {
        throw new BadRequestException({ message: plan.message, code: `ADJUSTMENT_${plan.error.toUpperCase()}`, errors: [{ field: 'quantity', message: plan.message }], decimals: item.decimals });
      }
      const after = Number((onHand + plan.delta).toFixed(3));
      const mode = (await this.settings.getIn(tx, ctx.orgId, 'inventory.negative_stock')) as string;
      if (after < 0 && mode === 'block') {
        throw new ConflictException({ message: `Stock would go to ${formatQty(after, item.decimals)}; the negative-stock setting blocks it`, code: 'NEGATIVE_STOCK', onHand, after });
      }

      const movement = await this.post(tx, ctx, {
        branchId,
        locationId: loc.id,
        variantId,
        unitId: item.unitId,
        delta: plan.delta,
        reason: reason as ManualReason,
        refType: 'manual',
        note,
        costPrice,
        batchId,
      });
      const [named] = batchId === null ? [] : await tx.select({ batchNo: batch.batchNo, expiryDate: batch.expiryDate }).from(batch).where(eq(batch.id, batchId));
      await this.audit.record(tx, ctx, {
        entity: 'stock',
        entityId: variantId,
        action: 'adjust',
        reason: note ?? undefined,
        before: { onHand },
        after: { onHand: after, delta: plan.delta, movementReason: reason, sku: item.sku, ...(named ? { batchNo: named.batchNo } : {}) },
      });
      const batchAfter = movement.batchOnHand;
      return {
        movementId: movement.movementId,
        variantId,
        branchId,
        reason,
        delta: plan.delta,
        onHand: after,
        onHandText: formatQty(after, item.decimals),
        negative: after < 0,
        warned: after < 0 && mode === 'warn',
        batch:
          batchId !== null && named && batchAfter !== null
            ? { id: batchId, batchNo: named.batchNo, expiryDate: named.expiryDate, onHand: batchAfter, onHandText: formatQty(batchAfter, item.decimals), negative: batchAfter < 0 }
            : null,
      };
    });
  }

  /**
   * One ledger row and its effect on the on-hand, inside the caller's
   * transaction. Every stock change in the product goes through here: manual
   * entries, purchases and their returns, later sales and transfers. The
   * on-hand is raised or lowered in one statement, so two changes to the same
   * item at the same moment cannot lose one another. A row that names a batch
   * moves that batch's figure in the same way (ADR-017).
   */
  async post(tx: Tx, ctx: TenantContext, m: StockPosting): Promise<{ movementId: string; onHand: number; batchOnHand: number | null }> {
    const delta = Number(m.delta.toFixed(3));
    const [movement] = await tx
      .insert(stockMovement)
      .values({
        orgId: ctx.orgId,
        branchId: m.branchId,
        locationId: m.locationId,
        variantId: m.variantId,
        batchId: m.batchId ?? null,
        qtyDelta: delta.toFixed(3),
        unitId: m.unitId,
        reason: m.reason,
        refType: m.refType,
        refId: m.refId ?? null,
        note: m.note ?? null,
        // Kept with the movement: what the goods had cost is asked for long after the cost price has changed (ADR-041).
        costPrice: m.costPrice === null || m.costPrice === undefined ? sql`coalesce((SELECT cost_price FROM inventory.batch WHERE org_id = ${ctx.orgId} AND id = ${m.batchId ?? null}), (SELECT cost_price FROM catalogue.variant WHERE org_id = ${ctx.orgId} AND id = ${m.variantId}))` : m.costPrice.toFixed(4),
        terminalId: ctx.terminalId,
        createdBy: ctx.userId,
      })
      .returning({ id: stockMovement.id });
    const [snapshot] = await tx
      .insert(stockSnapshot)
      .values({ orgId: ctx.orgId, locationId: m.locationId, variantId: m.variantId, qtyOnHand: delta.toFixed(3), asOf: new Date() })
      .onConflictDoUpdate({
        target: [stockSnapshot.orgId, stockSnapshot.locationId, stockSnapshot.variantId],
        set: { qtyOnHand: sql`inventory.stock_snapshot.qty_on_hand + excluded.qty_on_hand`, asOf: new Date() },
      })
      .returning({ qty: stockSnapshot.qtyOnHand });
    let batchOnHand: number | null = null;
    if (m.batchId) {
      const [figure] = await tx
        .insert(batchStock)
        .values({ orgId: ctx.orgId, locationId: m.locationId, variantId: m.variantId, batchId: m.batchId, qtyOnHand: delta.toFixed(3), asOf: new Date() })
        .onConflictDoUpdate({
          target: [batchStock.orgId, batchStock.locationId, batchStock.batchId],
          set: { qtyOnHand: sql`inventory.batch_stock.qty_on_hand + excluded.qty_on_hand`, asOf: new Date() },
        })
        .returning({ qty: batchStock.qtyOnHand });
      batchOnHand = Number(figure.qty);
    }
    return { movementId: movement.id, onHand: Number(snapshot.qty), batchOnHand };
  }

  /**
   * The batch of an item with that number: found, or recorded as it arrives.
   * Its dates never change once set: a second arrival under the same number
   * with other dates is refused (`BATCH_MISMATCH`, pointing at `field`). A
   * later arrival brings its cost and MRP up to date when it states them.
   */
  async batchFor(tx: Tx, orgId: string, variantId: string, b: BatchDetails, field: string): Promise<string> {
    const find = () =>
      tx
        .select()
        .from(batch)
        .where(and(eq(batch.orgId, orgId), eq(batch.variantId, variantId), eq(batch.batchNo, b.batchNo)));
    const mrp = b.mrp === null ? null : b.mrp.toFixed(2);
    const costPrice = b.costPrice === null ? null : b.costPrice.toFixed(4);
    let [existing] = await find();
    if (!existing) {
      const [created] = await tx.insert(batch).values({ orgId, variantId, batchNo: b.batchNo, expiryDate: b.expiryDate, mfgDate: b.mfgDate, mrp, costPrice }).onConflictDoNothing().returning({ id: batch.id });
      if (created) return created.id;
      // Someone else recorded this batch a moment ago: go on with theirs.
      [existing] = await find();
    }
    if ((b.expiryDate && existing.expiryDate && existing.expiryDate !== b.expiryDate) || (b.mfgDate && existing.mfgDate && existing.mfgDate !== b.mfgDate)) {
      throw new ConflictException({
        message: `Batch ${b.batchNo} of this item is already recorded with other dates`,
        code: 'BATCH_MISMATCH',
        field,
        expiryDate: existing.expiryDate,
        mfgDate: existing.mfgDate,
      });
    }
    await tx
      .update(batch)
      .set({ expiryDate: existing.expiryDate ?? b.expiryDate, mfgDate: existing.mfgDate ?? b.mfgDate, mrp: mrp ?? existing.mrp, costPrice: costPrice ?? existing.costPrice })
      .where(eq(batch.id, existing.id));
    return existing.id;
  }

  /** A batch as typed with a manual entry: its number and, if known, its dates and MRP. Problems go to `errors`. */
  private batchDetails(raw: unknown, costPrice: number | null, errors: Array<{ field: string; message: string }>): BatchDetails | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      errors.push({ field: 'batch', message: 'An object with batchNo and, if known, expiryDate, mfgDate and mrp' });
      return null;
    }
    const r = raw as Record<string, unknown>;
    const empty = (v: unknown) => v === undefined || v === null || v === '';
    const batchNo = typeof r['batchNo'] === 'string' ? r['batchNo'].trim() : '';
    if (batchNo.length < 1 || batchNo.length > 40) errors.push({ field: 'batch.batchNo', message: '1 to 40 characters' });
    const expiryDate = empty(r['expiryDate']) ? null : r['expiryDate'];
    const mfgDate = empty(r['mfgDate']) ? null : r['mfgDate'];
    if (expiryDate !== null && !isCalendarDay(expiryDate)) errors.push({ field: 'batch.expiryDate', message: 'YYYY-MM-DD' });
    if (mfgDate !== null && !isCalendarDay(mfgDate)) errors.push({ field: 'batch.mfgDate', message: 'YYYY-MM-DD' });
    if (isCalendarDay(expiryDate) && isCalendarDay(mfgDate) && expiryDate < mfgDate) errors.push({ field: 'batch.expiryDate', message: 'Before the date of manufacture' });
    if (isCalendarDay(mfgDate) && mfgDate > todayInIndia()) errors.push({ field: 'batch.mfgDate', message: 'Today or earlier' });
    const mrp = empty(r['mrp']) ? null : Number(r['mrp']);
    if (mrp !== null && (!Number.isFinite(mrp) || mrp < 0 || !hasAtMostDecimals(mrp, 2))) errors.push({ field: 'batch.mrp', message: 'Rupees with up to two decimals' });
    const cost = costPrice !== null && Number.isFinite(costPrice) && costPrice >= 0 ? costPrice : null;
    return { batchNo, expiryDate: expiryDate as string | null, mfgDate: mfgDate as string | null, mrp, costPrice: cost };
  }

  /** How many days ahead the shop wants to hear about a batch's expiry. */
  private async alertDays(tx: Tx, orgId: string): Promise<number> {
    return Number(await this.settings.getIn(tx, orgId, 'inventory.expiry_alert_days'));
  }

  /**
   * Holds the on-hand figures of these items until the transaction ends, and
   * returns them. Whoever decides on a figure (the block on negative stock, a
   * count) then posts against that same figure. The rows are always taken in
   * the same order, so two entries that touch the same items wait for each
   * other instead of deadlocking.
   */
  async lockItems(tx: Tx, orgId: string, locationId: string, variantIds: readonly string[]): Promise<Map<string, number>> {
    const ids = [...new Set(variantIds)].sort();
    if (ids.length === 0) return new Map();
    // An item that never moved has no figure yet: give it a zero to hold on to.
    await tx
      .insert(stockSnapshot)
      .values(ids.map((variantId) => ({ orgId, locationId, variantId, qtyOnHand: '0.000', asOf: new Date() })))
      .onConflictDoNothing();
    const rows = await tx
      .select({ variantId: stockSnapshot.variantId, qty: stockSnapshot.qtyOnHand })
      .from(stockSnapshot)
      .where(and(eq(stockSnapshot.orgId, orgId), eq(stockSnapshot.locationId, locationId), inArray(stockSnapshot.variantId, ids)))
      .orderBy(asc(stockSnapshot.variantId))
      .for('update');
    return new Map(rows.map((r) => [r.variantId, Number(r.qty)]));
  }

  /**
   * Refuses stock leaving the shop when it would take an item below zero and
   * the shop blocks negative stock. Holds the figures it decided on (see
   * `lockItems`), so the entries that follow are posted against them.
   */
  async assertCanLeave(tx: Tx, orgId: string, locationId: string, leaving: ReadonlyArray<{ variantId: string; name: string; qty: number }>): Promise<void> {
    const total = new Map<string, number>();
    for (const l of leaving) total.set(l.variantId, (total.get(l.variantId) ?? 0) + l.qty);
    const held = await this.lockItems(tx, orgId, locationId, [...total.keys()]);
    const mode = (await this.settings.getIn(tx, orgId, 'inventory.negative_stock')) as string;
    if (mode !== 'block') return;
    for (const [variantId, qty] of total) {
      const onHand = held.get(variantId) ?? 0;
      const after = Number((onHand - qty).toFixed(3));
      if (after < 0) {
        const name = leaving.find((l) => l.variantId === variantId)?.name ?? 'An item';
        throw new ConflictException({ message: `${name} would go below zero; the negative-stock setting blocks it`, code: 'NEGATIVE_STOCK', variantId, onHand, after });
      }
    }
  }

  /** The branch's default location, created on first use. */
  async defaultLocation(tx: Tx, orgId: string, branchId: string) {
    const [existing] = await tx
      .select()
      .from(location)
      .where(and(eq(location.orgId, orgId), eq(location.branchId, branchId), eq(location.isDefault, true)));
    if (existing) return existing;
    const [created] = await tx.insert(location).values({ orgId, branchId, name: 'Shop floor', nameTa: 'கடை தளம்', type: 'floor', isDefault: true }).returning();
    return created;
  }

  /** Items at or below their reorder level, for the dashboard and the stock page (AC-INV-006). */
  lowStock(ctx: TenantContext, branchId?: string) {
    return this.levels(ctx, branchId, undefined, true, false);
  }

  /** Items below zero: exceptions to fix (Offline-Sync §8). */
  exceptions(ctx: TenantContext, branchId?: string) {
    return this.levels(ctx, branchId, undefined, false, true);
  }
}
