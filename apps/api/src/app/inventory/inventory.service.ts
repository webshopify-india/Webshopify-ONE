import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { product, unit, variant } from '@webshopify-one/catalogue';
import { branch, user, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { MANUAL_REASONS, formatQty, location, planAdjustment, stockMovement, stockSnapshot, type ManualReason } from '@webshopify-one/inventory';
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { SettingsService } from '../settings/settings.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LevelRow {
  variantId: string;
  productId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  onHand: number;
  onHandText: string;
  reorderLevel: number | null;
  low: boolean;
  negative: boolean;
  lastMovementAt: Date | null;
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
  by: string | null;
  createdAt: Date;
}

@Injectable()
export class InventoryService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** On-hand per sellable item at a branch (all branches when none given), with low and negative flags. */
  async levels(ctx: TenantContext, branchId: string | undefined, query: string | undefined, onlyLow = false, onlyNegative = false): Promise<LevelRow[]> {
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    const q = (query ?? '').trim().replace(/[%_]/g, '');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const onHand = sql<string>`coalesce(sum(${stockSnapshot.qtyOnHand}), 0)`;
      const rows = await tx
        .select({
          variantId: variant.id,
          productId: product.id,
          name: product.name,
          nameTa: product.nameTa,
          sku: variant.sku,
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
        .leftJoin(location, branchId ? and(eq(location.orgId, ctx.orgId), eq(location.branchId, branchId)) : eq(location.orgId, ctx.orgId))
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
      return rows
        .map((r) => {
          const on = Number(r.onHand);
          const reorder = r.reorderLevel === null ? null : Number(r.reorderLevel);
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
          };
        })
        .filter((r) => (!onlyLow || r.low) && (!onlyNegative || r.negative));
    });
  }

  /** The ledger of one item, newest first. */
  async movements(ctx: TenantContext, variantId: string, branchId: string | undefined, limit = 50): Promise<MovementRow[]> {
    if (!UUID.test(variantId)) throw new BadRequestException('variantId must be a UUID');
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    const take = Math.min(Math.max(Number(limit) || 50, 1), 500);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const rows = await tx
        .select({ m: stockMovement, by: user.name, decimals: unit.decimals })
        .from(stockMovement)
        .innerJoin(unit, eq(unit.id, stockMovement.unitId))
        .leftJoin(user, eq(user.id, stockMovement.createdBy))
        .where(and(eq(stockMovement.orgId, ctx.orgId), eq(stockMovement.variantId, variantId), branchId ? eq(stockMovement.branchId, branchId) : undefined))
        // Rows written in one step carry the same time: their ids, which grow with time, keep the order steady.
        .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
        .limit(take);
      return rows.map(({ m, by, decimals }) => ({
        id: m.id,
        reason: m.reason,
        qtyDelta: Number(m.qtyDelta),
        qtyText: formatQty(Number(m.qtyDelta), decimals, true),
        note: m.note,
        refType: m.refType,
        by,
        createdAt: m.createdAt,
      }));
    });
  }

  /**
   * A manual stock entry: opening stock, a signed adjustment, wastage, or a
   * count that sets the on-hand. Writes the ledger row and the snapshot in one
   * transaction, honours the negative-stock setting, and audits the change.
   */
  async adjust(ctx: TenantContext, body: Record<string, unknown>) {
    await this.permissions.require(ctx, 'inventory.stock.adjust');
    const branchId = typeof body['branchId'] === 'string' ? body['branchId'] : '';
    const variantId = typeof body['variantId'] === 'string' ? body['variantId'] : '';
    const reason = body['reason'];
    const quantity = Number(body['quantity']);
    const note = typeof body['note'] === 'string' && body['note'].trim() ? body['note'].trim().slice(0, 300) : null;
    const costPrice = body['costPrice'] === undefined || body['costPrice'] === '' ? null : Number(body['costPrice']);
    const errors: Array<{ field: string; message: string }> = [];
    if (!UUID.test(branchId)) errors.push({ field: 'branchId', message: 'Branch id (UUID) is required' });
    if (!UUID.test(variantId)) errors.push({ field: 'variantId', message: 'Variant id (UUID) is required' });
    if (!MANUAL_REASONS.includes(reason as ManualReason)) errors.push({ field: 'reason', message: `One of ${MANUAL_REASONS.join(', ')}` });
    if (!Number.isFinite(quantity)) errors.push({ field: 'quantity', message: 'A number' });
    if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) errors.push({ field: 'costPrice', message: 'Rupees, zero or more' });
    if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });

    return withTenant(this.handle.db, ctx, async (tx) => {
      const [b] = await tx.select({ id: branch.id }).from(branch).where(and(eq(branch.id, branchId), eq(branch.orgId, ctx.orgId)));
      if (!b) throw new NotFoundException({ message: 'Branch not found', code: 'BRANCH_NOT_FOUND' });
      const [item] = await tx
        .select({ variantId: variant.id, unitId: unit.id, decimals: unit.decimals, name: product.name, sku: variant.sku })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(and(eq(variant.id, variantId), eq(variant.orgId, ctx.orgId), isNull(variant.deletedAt)));
      if (!item) throw new NotFoundException({ message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });

      const loc = await this.defaultLocation(tx, ctx.orgId, branchId);
      // Held until this entry is written: a count or a block on negative stock is decided on this very figure.
      const onHand = (await this.lockItems(tx, ctx.orgId, loc.id, [variantId])).get(variantId) ?? 0;

      const plan = planAdjustment({ reason: reason as ManualReason, quantity, onHand, decimals: item.decimals });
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
      });
      await this.audit.record(tx, ctx, {
        entity: 'stock',
        entityId: variantId,
        action: 'adjust',
        reason: note ?? undefined,
        before: { onHand },
        after: { onHand: after, delta: plan.delta, movementReason: reason, sku: item.sku },
      });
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
      };
    });
  }

  /**
   * One ledger row and its effect on the on-hand, inside the caller's
   * transaction. Every stock change in the product goes through here: manual
   * entries, purchases and their returns, later sales and transfers. The
   * on-hand is raised or lowered in one statement, so two changes to the same
   * item at the same moment cannot lose one another.
   */
  async post(tx: Tx, ctx: TenantContext, m: StockPosting): Promise<{ movementId: string; onHand: number }> {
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
        costPrice: m.costPrice === null || m.costPrice === undefined ? null : m.costPrice.toFixed(4),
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
    return { movementId: movement.id, onHand: Number(snapshot.qty) };
  }

  /** What is on hand of one item at one location now. */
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
    const [existing] = await tx.select().from(location).where(and(eq(location.orgId, orgId), eq(location.branchId, branchId), eq(location.isDefault, true)));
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
