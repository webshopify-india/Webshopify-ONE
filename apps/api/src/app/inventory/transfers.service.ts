import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { product, unit, variant } from '@webshopify-one/catalogue';
import { branch, organisation, user, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import {
  TRANSFER_REF,
  batch,
  formatQty,
  hasAtMostDecimals,
  planReceipt,
  todayInIndia,
  transfer,
  transferDocNo,
  transferLine,
  transferValue,
  type ReceiptFault,
  type TransferStatus,
} from '@webshopify-one/inventory';
import { financialYear } from '@webshopify-one/purchase';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { inScope } from '../branches/branch-rules';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { InventoryService } from './inventory.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Sending, receiving and cancelling a transfer change stock: the same permission as any stock entry by hand. */
const ADJUST = 'inventory.stock.adjust';
const NO_BATCH = 'none';
const MAX_LINES = 100;
const STATUSES: readonly string[] = ['in_transit', 'received', 'cancelled'];

type Body = Record<string, unknown>;
interface FieldError {
  field: string;
  message: string;
  code?: string;
}
const invalid = (errors: FieldError[]) => new BadRequestException({ message: 'Validation failed', errors });
const notFound = () => new NotFoundException({ message: 'Transfer not found', code: 'TRANSFER_NOT_FOUND' });
const present = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

interface BranchName {
  id: string;
  name: string;
  nameTa: string | null;
}

export interface TransferSummary {
  id: string;
  docNo: string;
  status: TransferStatus;
  from: BranchName;
  to: BranchName;
  /** Seen from the branch that was asked for: going `out` of it or coming `in`; null when no branch was named. */
  direction: 'out' | 'in' | null;
  sentAt: Date;
  sentBy: string | null;
  closedAt: Date | null;
  lines: number;
  /** At what the items cost on the day they were sent; `unvalued` lines are in no sum. */
  value: number;
  unvalued: number;
}

export interface TransferLineView {
  id: string;
  lineNo: number;
  variantId: string;
  name: string;
  nameTa: string | null;
  sku: string;
  hsnCode: string | null;
  unit: { code: string; name: string; nameTa: string | null; decimals: number };
  part: 'item' | 'batch' | 'none';
  batchId: string | null;
  batchNo: string | null;
  expiryDate: string | null;
  qtySent: number;
  qtySentText: string;
  /** Null while the transfer is on its way. */
  qtyReceived: number | null;
  qtyReceivedText: string | null;
  short: number | null;
  shortText: string | null;
  costPrice: number | null;
  value: number | null;
}

export interface TransferView extends Omit<TransferSummary, 'from' | 'to' | 'direction' | 'lines'> {
  /** The shop, for the delivery challan: both branches are places of this one registered person. */
  shop: { legalName: string; tradeName: string; gstin: string | null };
  from: BranchName & { address: Record<string, string>; stateCode: string };
  to: BranchName & { address: Record<string, string>; stateCode: string };
  note: string | null;
  closedBy: string | null;
  closeReason: string | null;
  lines: TransferLineView[];
  /** What the caller may do with it now: only at the branch they work at, and only while it is on its way. */
  can: { receive: boolean; cancel: boolean };
}

/**
 * Transfers between two branches of one shop (F-INV-011, AC-INV-010, ADR-020).
 *
 * Sending takes the goods out of the source branch at once. Until the
 * destination says what arrived they are on their way, in neither branch's
 * stock. On receipt everything that was sent enters the destination's records
 * and what was short is written off there in the same step. A transfer sent by
 * mistake is cancelled while it is on its way and the goods are back at the
 * source. Whoever sends or cancels works at the source; whoever receives works
 * at the destination; either of them may read it.
 */
@Injectable()
export class TransfersService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly access: BranchAccessService,
  ) {}

  /** Where goods can be sent to from a branch: the shop's other open branches, by name only. */
  async destinations(ctx: TenantContext, fromBranchId: string): Promise<BranchName[]> {
    if (!UUID.test(fromBranchId)) throw new BadRequestException('fromBranchId must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.access.require(tx, ctx, fromBranchId);
      return tx
        .select({ id: branch.id, name: branch.name, nameTa: branch.nameTa })
        .from(branch)
        .where(and(eq(branch.orgId, ctx.orgId), eq(branch.status, 'open'), ne(branch.id, fromBranchId)))
        .orderBy(asc(branch.id));
    });
  }

  /** The transfers that leave or reach a branch (every branch the caller works at when none is named), newest first. */
  async list(ctx: TenantContext, branchId?: string, status?: string): Promise<TransferSummary[]> {
    if (branchId && !UUID.test(branchId)) throw new BadRequestException('branchId must be a UUID');
    if (status && !STATUSES.includes(status)) throw new BadRequestException(`status must be one of ${STATUSES.join(', ')}`);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx, branchId);
      const here = ids === null ? undefined : or(this.access.condition(transfer.fromBranchId, ids), this.access.condition(transfer.toBranchId, ids));
      const rows = await this.headers(tx, ctx.orgId, and(here, status ? eq(transfer.status, status) : undefined), 200);
      return rows.map((r) => ({ ...r, direction: branchId ? (r.from.id === branchId ? ('out' as const) : ('in' as const)) : null }));
    });
  }

  /** One transfer with its lines, for someone who works at either end. */
  async get(ctx: TenantContext, id: string): Promise<TransferView> {
    if (!UUID.test(id)) throw notFound();
    const adjust = await this.permissions.has(ctx, ADJUST);
    return withTenant(this.handle.db, ctx, (tx) => this.view(tx, ctx, id, adjust));
  }

  /**
   * Send goods from one branch to another, in one step: the transfer, its
   * lines, and a ledger row per line that takes the goods out of the source.
   * All of it or none.
   */
  async send(ctx: TenantContext, body: Body): Promise<TransferView> {
    await this.permissions.require(ctx, ADJUST);
    const errors: FieldError[] = [];
    const fromBranchId = typeof body['fromBranchId'] === 'string' ? body['fromBranchId'] : '';
    const toBranchId = typeof body['toBranchId'] === 'string' ? body['toBranchId'] : '';
    if (!UUID.test(fromBranchId)) errors.push({ field: 'fromBranchId', message: 'Branch id (UUID) is required' });
    if (!UUID.test(toBranchId)) errors.push({ field: 'toBranchId', message: 'Choose the branch the goods go to', code: 'DESTINATION_NEEDED' });
    else if (toBranchId === fromBranchId) errors.push({ field: 'toBranchId', message: 'Goods are sent to another branch', code: 'SAME_BRANCH' });
    const note = present(body['note']) ? (typeof body['note'] === 'string' && body['note'].trim().length <= 300 ? body['note'].trim() : undefined) : null;
    if (note === undefined) errors.push({ field: 'note', message: 'Up to 300 characters' });
    const raw = Array.isArray(body['lines']) ? (body['lines'] as Body[]) : [];
    if (raw.length === 0) errors.push({ field: 'lines', message: 'At least one item', code: 'NO_LINES' });
    if (raw.length > MAX_LINES) errors.push({ field: 'lines', message: `At most ${MAX_LINES} items on one transfer` });
    const asked = raw.slice(0, MAX_LINES).map((r, i) => {
      const variantId = typeof r?.['variantId'] === 'string' ? r['variantId'] : '';
      const qty = typeof r?.['qty'] === 'number' ? r['qty'] : Number.NaN;
      const batchRaw = present(r?.['batchId']) ? r['batchId'] : null;
      if (!UUID.test(variantId)) errors.push({ field: `lines.${i}.variantId`, message: 'Choose an item' });
      if (!Number.isFinite(qty) || qty <= 0) errors.push({ field: `lines.${i}.qty`, message: 'More than zero', code: 'QTY_NEEDED' });
      if (batchRaw !== null && batchRaw !== NO_BATCH && !(typeof batchRaw === 'string' && UUID.test(batchRaw))) errors.push({ field: `lines.${i}.batchId`, message: 'A batch id (UUID), or "none" for stock without a batch' });
      return { index: i, variantId, qty, batchId: batchRaw as string | null };
    });
    if (errors.length) throw invalid(errors);

    const id = await withTenant(this.handle.db, ctx, async (tx) => {
      // The caller works at the source and it is open; the destination exists and is open. Both stay so until the goods have left.
      await this.access.forEntry(tx, ctx, fromBranchId);
      const [to] = await tx.select({ id: branch.id, status: branch.status }).from(branch).where(and(eq(branch.id, toBranchId), eq(branch.orgId, ctx.orgId))).for('share');
      if (!to) throw new NotFoundException({ message: 'Branch not found', code: 'BRANCH_NOT_FOUND' });
      if (to.status !== 'open') throw new ConflictException({ message: 'The branch the goods go to is closed', code: 'BRANCH_CLOSED' });
      const [from] = await tx.select({ invoicePrefix: branch.invoicePrefix }).from(branch).where(and(eq(branch.id, fromBranchId), eq(branch.orgId, ctx.orgId)));

      const items = await tx
        .select({ variantId: variant.id, name: product.name, trackBatches: product.trackBatches, costPrice: variant.costPrice, unitId: unit.id, decimals: unit.decimals })
        .from(variant)
        .innerJoin(product, eq(product.id, variant.productId))
        .innerJoin(unit, eq(unit.id, product.baseUnitId))
        .where(and(eq(variant.orgId, ctx.orgId), inArray(variant.id, [...new Set(asked.map((a) => a.variantId))]), isNull(variant.deletedAt), isNull(product.deletedAt)));
      const itemOf = new Map(items.map((i) => [i.variantId, i]));
      const named = asked.filter((a) => a.batchId !== null && a.batchId !== NO_BATCH).map((a) => a.batchId as string);
      const batches = named.length ? await tx.select({ id: batch.id, variantId: batch.variantId }).from(batch).where(and(eq(batch.orgId, ctx.orgId), inArray(batch.id, named))) : [];
      const seen = new Set<string>();
      const lines = asked.map((a) => {
        const item = itemOf.get(a.variantId);
        if (!item) {
          errors.push({ field: `lines.${a.index}.variantId`, message: 'Product not found', code: 'PRODUCT_NOT_FOUND' });
          return null;
        }
        if (!hasAtMostDecimals(a.qty, item.decimals)) {
          errors.push({ field: `lines.${a.index}.qty`, message: item.decimals === 0 ? 'A whole number for this unit' : `Up to ${item.decimals} decimals for this unit`, code: item.decimals === 0 ? 'QTY_WHOLE' : 'QTY_DECIMALS' });
        }
        // Kept by batch: the line says which batch goes. Otherwise the item as a whole, unless a part is named.
        if (item.trackBatches && (a.batchId === null || a.batchId === NO_BATCH)) {
          errors.push({ field: `lines.${a.index}.batchId`, message: 'This item is kept by batch: name the batch', code: 'BATCH_REQUIRED' });
        }
        const batchId = a.batchId !== null && a.batchId !== NO_BATCH ? a.batchId : null;
        if (batchId && !batches.some((b) => b.id === batchId && b.variantId === a.variantId)) {
          errors.push({ field: `lines.${a.index}.batchId`, message: 'That batch does not belong to this item', code: 'BATCH_NOT_FOUND' });
        }
        const part: 'item' | 'batch' | 'none' = batchId ? 'batch' : a.batchId === NO_BATCH ? 'none' : 'item';
        const key = `${a.variantId}:${part}:${batchId ?? ''}`;
        if (seen.has(key)) errors.push({ field: `lines.${a.index}.variantId`, message: 'This item is on the transfer already', code: 'DUPLICATE_LINE' });
        seen.add(key);
        return { ...a, item, part, batchId };
      });
      if (errors.length) throw invalid(errors);
      const sending = lines.filter((l): l is NonNullable<typeof l> => l !== null);

      const fromLocation = await this.inventory.defaultLocation(tx, ctx.orgId, fromBranchId);
      const toLocation = await this.inventory.defaultLocation(tx, ctx.orgId, toBranchId);
      // Holds each item's figure at the source until the goods have left, and refuses what the shop's setting on negative stock refuses.
      await this.inventory.assertCanLeave(tx, ctx.orgId, fromLocation.id, sending.map((l) => ({ variantId: l.variantId, name: l.item.name, qty: l.qty })));

      // The next number in the source branch's series for this financial year: one at a time.
      const fy = financialYear(todayInIndia());
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`transfer:${ctx.orgId}:${fromBranchId}`}, 0))`);
      const [last] = await tx
        .select({ n: sql<number>`coalesce(max(${transfer.sequence}), 0)::int` })
        .from(transfer)
        .where(and(eq(transfer.orgId, ctx.orgId), eq(transfer.fromBranchId, fromBranchId), eq(transfer.financialYear, fy)));
      const sequence = (last?.n ?? 0) + 1;
      const [row] = await tx
        .insert(transfer)
        .values({
          orgId: ctx.orgId,
          docNo: transferDocNo(from?.invoicePrefix ?? '', fy, sequence),
          financialYear: fy,
          sequence,
          fromBranchId,
          toBranchId,
          fromLocationId: fromLocation.id,
          toLocationId: toLocation.id,
          note: note ?? null,
          sentBy: ctx.userId,
        })
        .returning({ id: transfer.id, docNo: transfer.docNo });
      for (const [i, l] of sending.entries()) {
        const costPrice = l.item.costPrice === null ? null : Number(l.item.costPrice);
        const [line] = await tx
          .insert(transferLine)
          .values({ orgId: ctx.orgId, transferId: row.id, lineNo: i + 1, variantId: l.variantId, unitId: l.item.unitId, part: l.part, batchId: l.batchId, qtySent: l.qty.toFixed(3), costPrice: costPrice === null ? null : costPrice.toFixed(4) })
          .returning({ id: transferLine.id });
        await this.inventory.post(tx, ctx, { branchId: fromBranchId, locationId: fromLocation.id, variantId: l.variantId, unitId: l.item.unitId, delta: -l.qty, reason: 'transfer_out', refType: TRANSFER_REF, refId: line.id, batchId: l.batchId, costPrice });
      }
      await this.audit.record(tx, ctx, { entity: 'transfer', entityId: row.id, action: 'send', after: { docNo: row.docNo, fromBranchId, toBranchId, lines: sending.length } });
      return row.id;
    });
    return this.get(ctx, id);
  }

  /**
   * Say what arrived. Everything that was sent enters the destination's
   * records; what was short is written off there in the same step, with the
   * reason, and the transfer is closed.
   */
  async receive(ctx: TenantContext, id: string, body: Body): Promise<TransferView> {
    if (!UUID.test(id)) throw notFound();
    await this.permissions.require(ctx, ADJUST);
    const answered = (Array.isArray(body['lines']) ? (body['lines'] as Body[]) : []).map((r) => ({ lineId: typeof r?.['lineId'] === 'string' ? r['lineId'] : '', qtyReceived: r?.['qtyReceived'] }));
    const reason = typeof body['reason'] === 'string' && body['reason'].trim() ? body['reason'].trim() : null;
    if (reason !== null && (reason.length < 3 || reason.length > 300)) throw invalid([{ field: 'reason', message: 'Say why, in 3 to 300 characters', code: 'SHORT_REASON' }]);

    await withTenant(this.handle.db, ctx, async (tx) => {
      const t = await this.hold(tx, ctx.orgId, id);
      await this.access.forEntry(tx, ctx, t.toBranchId);
      if (t.status !== 'in_transit') throw this.closed(t);
      const lines = await tx
        .select({ id: transferLine.id, lineNo: transferLine.lineNo, variantId: transferLine.variantId, unitId: transferLine.unitId, batchId: transferLine.batchId, qtySent: transferLine.qtySent, decimals: unit.decimals })
        .from(transferLine)
        .innerJoin(unit, eq(unit.id, transferLine.unitId))
        .where(and(eq(transferLine.transferId, id), eq(transferLine.orgId, ctx.orgId)))
        .orderBy(asc(transferLine.lineNo));
      const plan = planReceipt(lines.map((l) => ({ lineId: l.id, qtySent: Number(l.qtySent), decimals: l.decimals })), answered);
      if (plan.errors.length) {
        const said: Record<ReceiptFault, [string, string]> = {
          missing: ['Say what arrived of every line', 'RECEIPT_INCOMPLETE'],
          unknown: ['This line is not on the transfer', 'LINE_NOT_FOUND'],
          twice: ['This line is answered twice', 'LINE_TWICE'],
          number: ['A number, zero or more', 'QTY_NEEDED'],
          decimals: ['More decimals than this unit allows', 'QTY_DECIMALS'],
          more: ['More than was sent cannot arrive', 'RECEIVED_MORE'],
        };
        throw invalid(plan.errors.map((e) => ({ field: `lines.${Math.max(lines.findIndex((l) => l.id === e.lineId), 0)}.qtyReceived`, message: said[e.fault][0], code: said[e.fault][1] })));
      }
      if (plan.short && reason === null) throw invalid([{ field: 'reason', message: 'Less arrived than was sent: say why, in 3 to 300 characters', code: 'SHORT_REASON' }]);

      // Holds each item's figure at the destination while the goods come in.
      await this.inventory.lockItems(tx, ctx.orgId, t.toLocationId, lines.map((l) => l.variantId));
      for (const l of lines) {
        const arrived = plan.lines.find((p) => p.lineId === l.id);
        if (!arrived) continue;
        await tx.update(transferLine).set({ qtyReceived: arrived.received.toFixed(3) }).where(eq(transferLine.id, l.id));
        const posting = { branchId: t.toBranchId, locationId: t.toLocationId, variantId: l.variantId, unitId: l.unitId, refType: TRANSFER_REF, refId: l.id, batchId: l.batchId };
        // All that was sent comes into the records; what did not arrive leaves them again as wastage, so every unit has a row.
        await this.inventory.post(tx, ctx, { ...posting, delta: Number(l.qtySent), reason: 'transfer_in' });
        if (arrived.short > 0) await this.inventory.post(tx, ctx, { ...posting, delta: -arrived.short, reason: 'wastage', note: reason });
      }
      await tx.update(transfer).set({ status: 'received', closedBy: ctx.userId, closedAt: new Date(), closeReason: plan.short ? reason : null }).where(eq(transfer.id, id));
      const short = plan.lines.filter((p) => p.short > 0).length;
      await this.audit.record(tx, ctx, { entity: 'transfer', entityId: id, action: 'receive', reason: plan.short ? (reason ?? undefined) : undefined, before: { status: t.status }, after: { status: 'received', lines: lines.length, shortLines: short } });
    });
    return this.get(ctx, id);
  }

  /** Take back a transfer that should not have been sent, while it is on its way: the goods are at the source again. */
  async cancel(ctx: TenantContext, id: string, body: Body): Promise<TransferView> {
    if (!UUID.test(id)) throw notFound();
    await this.permissions.require(ctx, ADJUST);
    const reason = typeof body['reason'] === 'string' ? body['reason'].trim() : '';
    if (reason.length < 3 || reason.length > 300) throw invalid([{ field: 'reason', message: 'Say why, in 3 to 300 characters', code: 'CANCEL_REASON' }]);

    await withTenant(this.handle.db, ctx, async (tx) => {
      const t = await this.hold(tx, ctx.orgId, id);
      await this.access.forEntry(tx, ctx, t.fromBranchId);
      if (t.status !== 'in_transit') throw this.closed(t);
      const lines = await tx.select().from(transferLine).where(and(eq(transferLine.transferId, id), eq(transferLine.orgId, ctx.orgId))).orderBy(asc(transferLine.lineNo));
      await this.inventory.lockItems(tx, ctx.orgId, t.fromLocationId, lines.map((l) => l.variantId));
      for (const l of lines) {
        // A row of the same kind as the one that took the goods out, the other way round: history is added to, not rewritten.
        await this.inventory.post(tx, ctx, { branchId: t.fromBranchId, locationId: t.fromLocationId, variantId: l.variantId, unitId: l.unitId, delta: Number(l.qtySent), reason: 'transfer_out', refType: TRANSFER_REF, refId: l.id, batchId: l.batchId, note: reason });
      }
      await tx.update(transfer).set({ status: 'cancelled', closedBy: ctx.userId, closedAt: new Date(), closeReason: reason }).where(eq(transfer.id, id));
      await this.audit.record(tx, ctx, { entity: 'transfer', entityId: id, action: 'cancel', reason, before: { status: t.status }, after: { status: 'cancelled' } });
    });
    return this.get(ctx, id);
  }

  /** Holds the transfer until the transaction ends: a receipt and a cancellation of the same transfer wait for each other. */
  private async hold(tx: Tx, orgId: string, id: string) {
    const [row] = await tx.select().from(transfer).where(and(eq(transfer.id, id), eq(transfer.orgId, orgId))).for('update');
    if (!row) throw notFound();
    return row;
  }

  private closed(t: { docNo: string; status: string }) {
    return new ConflictException({ message: `Transfer ${t.docNo} is ${t.status === 'received' ? 'received' : 'cancelled'}: nothing more can be done with it`, code: 'TRANSFER_CLOSED', status: t.status });
  }

  private async headers(tx: Tx, orgId: string, where: SQL | undefined, limit: number): Promise<Array<Omit<TransferSummary, 'direction'> & { closedBy: string | null }>> {
    const fromBranch = alias(branch, 'from_branch');
    const toBranch = alias(branch, 'to_branch');
    const closer = sql<string | null>`(SELECT u.name FROM core."user" u WHERE u.id = ${transfer.closedBy})`;
    const rows = await tx
      .select({ t: transfer, fromName: fromBranch.name, fromNameTa: fromBranch.nameTa, toName: toBranch.name, toNameTa: toBranch.nameTa, sentBy: user.name, closedBy: closer })
      .from(transfer)
      .innerJoin(fromBranch, eq(fromBranch.id, transfer.fromBranchId))
      .innerJoin(toBranch, eq(toBranch.id, transfer.toBranchId))
      .leftJoin(user, eq(user.id, transfer.sentBy))
      .where(and(eq(transfer.orgId, orgId), where))
      .orderBy(desc(transfer.sentAt), desc(transfer.id))
      .limit(limit);
    if (rows.length === 0) return [];
    const lines = await tx
      .select({ transferId: transferLine.transferId, qtySent: transferLine.qtySent, costPrice: transferLine.costPrice })
      .from(transferLine)
      .where(and(eq(transferLine.orgId, orgId), inArray(transferLine.transferId, rows.map((r) => r.t.id))));
    return rows.map((r) => {
      const own = lines.filter((l) => l.transferId === r.t.id);
      const worth = transferValue(own.map((l) => ({ qty: Number(l.qtySent), costPrice: l.costPrice === null ? null : Number(l.costPrice) })));
      return {
        id: r.t.id,
        docNo: r.t.docNo,
        status: r.t.status as TransferStatus,
        from: { id: r.t.fromBranchId, name: r.fromName, nameTa: r.fromNameTa },
        to: { id: r.t.toBranchId, name: r.toName, nameTa: r.toNameTa },
        sentAt: r.t.sentAt,
        sentBy: r.sentBy,
        closedAt: r.t.closedAt,
        closedBy: r.closedBy,
        lines: own.length,
        value: worth.value,
        unvalued: worth.unvalued,
      };
    });
  }

  private async view(tx: Tx, ctx: TenantContext, id: string, adjust: boolean): Promise<TransferView> {
    const [header] = await this.headers(tx, ctx.orgId, eq(transfer.id, id), 1);
    if (!header) throw notFound();
    // Either end may read it: the branch that sent it and the branch it is going to.
    const scope = await this.access.scope(tx, ctx);
    const atSource = inScope(scope, header.from.id);
    const atDestination = inScope(scope, header.to.id);
    if (!atSource && !atDestination) throw new ForbiddenException({ message: 'You do not work at this branch', code: 'BRANCH_NOT_ALLOWED' });
    const [raw] = await tx.select({ note: transfer.note, closeReason: transfer.closeReason }).from(transfer).where(eq(transfer.id, id));
    const [org] = await tx.select({ legalName: organisation.legalName, tradeName: organisation.tradeName, gstin: organisation.gstin }).from(organisation).where(eq(organisation.id, ctx.orgId));
    const ends = await tx.select({ id: branch.id, address: branch.address, stateCode: branch.stateCode }).from(branch).where(and(eq(branch.orgId, ctx.orgId), inArray(branch.id, [header.from.id, header.to.id])));
    const end = (branchId: string) => {
      const found = ends.find((e) => e.id === branchId);
      return { address: (found?.address ?? {}) as Record<string, string>, stateCode: found?.stateCode ?? '' };
    };
    const rows = await tx
      .select({ l: transferLine, name: product.name, nameTa: product.nameTa, hsnCode: product.hsnCode, sku: variant.sku, u: unit, batchNo: batch.batchNo, expiryDate: batch.expiryDate })
      .from(transferLine)
      .innerJoin(variant, eq(variant.id, transferLine.variantId))
      .innerJoin(product, eq(product.id, variant.productId))
      .innerJoin(unit, eq(unit.id, transferLine.unitId))
      .leftJoin(batch, eq(batch.id, transferLine.batchId))
      .where(and(eq(transferLine.transferId, id), eq(transferLine.orgId, ctx.orgId)))
      .orderBy(asc(transferLine.lineNo));
    const onItsWay = header.status === 'in_transit';
    return {
      ...header,
      shop: { legalName: org?.legalName ?? '', tradeName: org?.tradeName ?? '', gstin: org?.gstin ?? null },
      from: { ...header.from, ...end(header.from.id) },
      to: { ...header.to, ...end(header.to.id) },
      note: raw?.note ?? null,
      closeReason: raw?.closeReason ?? null,
      lines: rows.map(({ l, name, nameTa, hsnCode, sku, u, batchNo, expiryDate }) => {
        const qtySent = Number(l.qtySent);
        const qtyReceived = l.qtyReceived === null ? null : Number(l.qtyReceived);
        const short = qtyReceived === null ? null : Number((qtySent - qtyReceived).toFixed(3));
        const costPrice = l.costPrice === null ? null : Number(l.costPrice);
        return {
          id: l.id,
          lineNo: l.lineNo,
          variantId: l.variantId,
          name,
          nameTa,
          sku,
          hsnCode,
          unit: { code: u.code, name: u.name, nameTa: u.nameTa, decimals: u.decimals },
          part: l.part as 'item' | 'batch' | 'none',
          batchId: l.batchId,
          batchNo,
          expiryDate,
          qtySent,
          qtySentText: formatQty(qtySent, u.decimals),
          qtyReceived,
          qtyReceivedText: qtyReceived === null ? null : formatQty(qtyReceived, u.decimals),
          short,
          shortText: short === null ? null : formatQty(short, u.decimals),
          costPrice,
          value: costPrice === null ? null : transferValue([{ qty: qtySent, costPrice }]).value,
        };
      }),
      can: { receive: onItsWay && adjust && atDestination, cancel: onItsWay && adjust && atSource },
    };
  }
}
