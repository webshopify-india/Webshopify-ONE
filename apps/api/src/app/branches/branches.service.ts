import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { branch, organisation, terminal, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { batchStock, location, stockCount, stockSnapshot, transfer } from '@webshopify-one/inventory';
import { and, asc, count, eq, ne, or, sql, type SQL } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { EntitlementsService } from '../platform/entitlements.service';
import { BranchAccessService } from './branch-access.service';
import { parseBranchPatch, parseNewBranch, prefixesClash, proposePrefix, type BranchAddress, type FieldError } from './branch-rules';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Add a branch, close one, open it again: the owner's alone (no role holds it). */
const MANAGE = 'core.branch.manage';
/** Keep a branch's name, address and FSSAI number right: managers, for the branches they work at. */
const EDIT = 'core.branch.edit';

export interface BranchView {
  id: string;
  code: string;
  name: string;
  nameTa: string | null;
  address: BranchAddress;
  stateCode: string;
  fssaiNumber: string | null;
  /** The letters that start this branch's bill numbers. */
  invoicePrefix: string;
  status: 'open' | 'closed';
  closedAt: Date | null;
  /** Counters at this branch that are not deactivated. */
  counters: number;
  /** The branch made when the shop was set up. */
  first: boolean;
}

export interface BranchesView {
  branches: BranchView[];
  /** How many branches the shop has open: a number only, also for someone who works at one of them (stock moves between branches only when there are two). */
  openInShop: number;
  /** How many open branches the plan allows (null: as many as wanted) and how many are open. For whoever may add one. */
  limit: { allowed: number | null; open: number } | null;
  can: { manage: boolean; edit: boolean };
}

const invalid = (errors: FieldError[]) => new BadRequestException({ message: 'Validation failed', errors });
const notFound = () => new NotFoundException({ message: 'Branch not found', code: 'BRANCH_NOT_FOUND' });
/** The constraint a write ran into, when that is why it failed. The database layer wraps the driver's error. */
const uniqueHit = (error: unknown): string | null => {
  const cause = (error as { cause?: unknown } | null)?.cause ?? error;
  const e = cause as { code?: string; constraint?: string } | null;
  return e?.code === '23505' ? (e.constraint ?? '') : null;
};
const prefixTaken = (prefix: string, other?: string) =>
  new ConflictException({
    message: other && other !== prefix ? `Bill prefix ${prefix} would read like ${other}, the prefix of another branch` : `Another branch already uses the bill prefix ${prefix}`,
    code: 'PREFIX_TAKEN',
    errors: [{ field: 'invoicePrefix', message: 'In use, or the beginning of one in use, at another branch', code: 'PREFIX_TAKEN' }],
  });

/**
 * A shop's branches (F-ADMIN-002, AC-ADMIN-002; ADR-019): the places of one
 * business under one GST registration. The owner adds a branch within the plan's
 * limit, closes one that is no longer run and opens it again; a manager keeps
 * the details of the branches they work at. A branch is never deleted.
 */
@Injectable()
export class BranchesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly access: BranchAccessService,
  ) {}

  /** The branches the caller works at, the first one first; with the plan's limit for whoever may add one. */
  async list(ctx: TenantContext): Promise<BranchesView> {
    const [manage, edit] = await Promise.all([this.permissions.has(ctx, MANAGE), this.permissions.has(ctx, EDIT)]);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const ids = await this.access.within(tx, ctx);
      const branches = await this.views(tx, ctx.orgId, this.access.condition(branch.id, ids));
      const openInShop = await this.openCount(tx, ctx.orgId);
      let limit: BranchesView['limit'] = null;
      if (manage) {
        const row = await this.entitlements.current(tx, ctx, 'ADMIN', 'branches');
        limit = { allowed: row?.enabled ? (row.limitValue ?? null) : 0, open: openInShop };
      }
      return { branches, openInShop, limit, can: { manage, edit: manage || edit } };
    });
  }

  /** Add a branch in the shop's own State, within the plan's limit, with a bill prefix no other branch can be confused with. */
  async create(ctx: TenantContext, body: unknown): Promise<BranchView> {
    await this.permissions.require(ctx, MANAGE);
    const { value, errors } = parseNewBranch(body);
    if (errors.length) throw invalid(errors);
    let prefix = value.invoicePrefix;
    try {
      return await withTenant(this.handle.db, ctx, async (tx) => {
        await this.oneAtATime(tx, ctx.orgId);
        const [org] = await tx.select({ stateCode: organisation.stateCode }).from(organisation).where(eq(organisation.id, ctx.orgId));
        if (!org) throw new NotFoundException('Organisation not found');
        // One GST registration is for one State (CGST Act s.25): a place in another State is another business in this product.
        if (value.stateCode !== undefined && value.stateCode !== org.stateCode) {
          throw invalid([{ field: 'stateCode', message: `A branch is in the shop's own State (${org.stateCode}); a place in another State needs its own GST registration and its own account here`, code: 'OTHER_STATE' }]);
        }
        await this.entitlements.requireBelowLimit(tx, ctx, 'ADMIN', 'branches', await this.openCount(tx, ctx.orgId));

        const existing = await tx.select({ name: branch.name, invoicePrefix: branch.invoicePrefix }).from(branch).where(eq(branch.orgId, ctx.orgId));
        const taken = existing.map((b) => b.invoicePrefix);
        if (prefix) {
          const chosen = prefix;
          const clash = taken.find((t) => prefixesClash(chosen, t));
          if (clash) throw prefixTaken(chosen, clash);
        } else {
          prefix = proposePrefix(value.name, taken) ?? undefined;
          if (!prefix) throw new ConflictException({ message: 'No bill prefix is left for another branch of this shop', code: 'PREFIX_TAKEN' });
        }

        const [row] = await tx
          .insert(branch)
          .values({
            orgId: ctx.orgId,
            // The short code of a branch is its bill prefix: one thing to remember, and unlike any other branch's.
            code: prefix,
            name: value.name,
            nameTa: value.nameTa,
            address: value.address,
            stateCode: org.stateCode,
            placeOfSupply: org.stateCode,
            fssaiNumber: value.fssaiNumber,
            invoicePrefix: prefix,
          })
          .returning();
        await this.audit.record(tx, ctx, {
          entity: 'branch',
          entityId: row.id,
          action: 'create',
          after: { name: row.name, nameTa: row.nameTa, invoicePrefix: row.invoicePrefix, stateCode: row.stateCode, fssaiNumber: row.fssaiNumber, address: row.address },
        });
        return this.view(tx, ctx.orgId, row.id);
      });
    } catch (error) {
      const hit = uniqueHit(error);
      if (hit === 'branch_org_invoice_prefix_uq' || hit === 'branch_invoice_prefix_distinct' || hit === 'branch_org_code_uq') throw prefixTaken(prefix ?? '');
      throw error;
    }
  }

  /** Change how a branch is called, where it is, or its FSSAI number. Its prefix and its State stay. */
  async update(ctx: TenantContext, id: string, body: unknown): Promise<BranchView> {
    if (!UUID.test(id)) throw notFound();
    if (!((await this.permissions.has(ctx, MANAGE)) || (await this.permissions.has(ctx, EDIT)))) throw new ForbiddenException(`Missing permission ${EDIT}`);
    const { value, errors } = parseBranchPatch(body);
    if (errors.length) throw invalid(errors);
    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.access.require(tx, ctx, id);
      const [before] = await tx.select().from(branch).where(and(eq(branch.id, id), eq(branch.orgId, ctx.orgId))).for('update');
      if (!before) throw notFound();
      const [row] = await tx.update(branch).set({ ...value, updatedAt: new Date() }).where(eq(branch.id, id)).returning();
      const changed = Object.keys(value) as Array<keyof typeof value>;
      await this.audit.record(tx, ctx, {
        entity: 'branch',
        entityId: id,
        action: 'update',
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, row[k]])),
      });
      return this.view(tx, ctx.orgId, id);
    });
  }

  /**
   * Close a branch the shop no longer runs. Its records stay; nothing new is
   * entered for it. Refused while anything is left to settle there: stock on
   * hand, an open count, a counter that still works; and a shop keeps one open branch.
   */
  async close(ctx: TenantContext, id: string, body: Record<string, unknown>): Promise<BranchView> {
    if (!UUID.test(id)) throw notFound();
    await this.permissions.require(ctx, MANAGE);
    const reason = typeof body['reason'] === 'string' && body['reason'].trim() ? body['reason'].trim().slice(0, 300) : undefined;
    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.oneAtATime(tx, ctx.orgId);
      // Holding the branch makes this and any entry at it wait for each other (BranchAccessService.forEntry).
      const [before] = await tx.select().from(branch).where(and(eq(branch.id, id), eq(branch.orgId, ctx.orgId))).for('update');
      if (!before) throw notFound();
      if (before.status === 'closed') throw new ConflictException({ message: 'This branch is already closed', code: 'BRANCH_CLOSED' });
      if ((await this.openCount(tx, ctx.orgId)) <= 1) throw new ConflictException({ message: 'A shop keeps at least one open branch', code: 'LAST_BRANCH' });

      const [counting] = await tx
        .select({ countNo: stockCount.countNo })
        .from(stockCount)
        .where(and(eq(stockCount.orgId, ctx.orgId), eq(stockCount.branchId, id), eq(stockCount.status, 'open')));
      if (counting) throw new ConflictException({ message: `Count ${counting.countNo} is still open at this branch: post or cancel it first`, code: 'COUNT_OPEN', countNo: counting.countNo });

      // Goods on their way from here or to here belong to no branch yet: they arrive, or come back, first.
      const [moving] = await tx
        .select({ docNo: transfer.docNo })
        .from(transfer)
        .where(and(eq(transfer.orgId, ctx.orgId), eq(transfer.status, 'in_transit'), or(eq(transfer.fromBranchId, id), eq(transfer.toBranchId, id))));
      if (moving) throw new ConflictException({ message: `Transfer ${moving.docNo} is still on its way from or to this branch: receive it or cancel it first`, code: 'TRANSFER_ON_ITS_WAY', docNo: moving.docNo });

      const [{ n: counters }] = await tx.select({ n: count() }).from(terminal).where(and(eq(terminal.orgId, ctx.orgId), eq(terminal.branchId, id), ne(terminal.status, 'deactivated')));
      if (Number(counters) > 0) throw new ConflictException({ message: `${counters} counter(s) of this branch still work: deactivate them first`, code: 'BRANCH_HAS_COUNTERS', counters: Number(counters) });

      // Stock cannot sit at a place that is closed: it is moved or written off first, so the records say where it went.
      const [{ n: items }] = await tx
        .select({ n: count() })
        .from(stockSnapshot)
        .innerJoin(location, eq(location.id, stockSnapshot.locationId))
        .where(and(eq(stockSnapshot.orgId, ctx.orgId), eq(location.branchId, id), ne(stockSnapshot.qtyOnHand, '0')));
      const [{ n: batches }] = await tx
        .select({ n: count() })
        .from(batchStock)
        .innerJoin(location, eq(location.id, batchStock.locationId))
        .where(and(eq(batchStock.orgId, ctx.orgId), eq(location.branchId, id), ne(batchStock.qtyOnHand, '0')));
      if (Number(items) > 0 || Number(batches) > 0) {
        throw new ConflictException({
          message: `This branch still has stock in its records (${Number(items) || Number(batches)} item(s)): bring every figure to zero first`,
          code: 'BRANCH_HAS_STOCK',
          items: Number(items),
          batches: Number(batches),
        });
      }

      const [row] = await tx.update(branch).set({ status: 'closed', closedAt: new Date(), updatedAt: new Date() }).where(eq(branch.id, id)).returning();
      await this.audit.record(tx, ctx, { entity: 'branch', entityId: id, action: 'close', reason, before: { status: before.status }, after: { status: row.status } });
      return this.view(tx, ctx.orgId, id);
    });
  }

  /** Open a closed branch again, within the plan's limit. */
  async reopen(ctx: TenantContext, id: string): Promise<BranchView> {
    if (!UUID.test(id)) throw notFound();
    await this.permissions.require(ctx, MANAGE);
    return withTenant(this.handle.db, ctx, async (tx) => {
      await this.oneAtATime(tx, ctx.orgId);
      const [before] = await tx.select().from(branch).where(and(eq(branch.id, id), eq(branch.orgId, ctx.orgId))).for('update');
      if (!before) throw notFound();
      if (before.status === 'open') throw new ConflictException({ message: 'This branch is open', code: 'BRANCH_OPEN' });
      await this.entitlements.requireBelowLimit(tx, ctx, 'ADMIN', 'branches', await this.openCount(tx, ctx.orgId));
      const [row] = await tx.update(branch).set({ status: 'open', closedAt: null, updatedAt: new Date() }).where(eq(branch.id, id)).returning();
      await this.audit.record(tx, ctx, { entity: 'branch', entityId: id, action: 'reopen', before: { status: before.status }, after: { status: row.status } });
      return this.view(tx, ctx.orgId, id);
    });
  }

  /** A shop's branches are added, closed and opened one at a time, so the plan's limit is counted on settled figures (the database takes the same hold for the prefix). */
  private async oneAtATime(tx: Tx, orgId: string): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`branches:${orgId}`}, 0))`);
  }

  private async openCount(tx: Tx, orgId: string): Promise<number> {
    const [{ n }] = await tx.select({ n: count() }).from(branch).where(and(eq(branch.orgId, orgId), eq(branch.status, 'open')));
    return Number(n);
  }

  private async view(tx: Tx, orgId: string, id: string): Promise<BranchView> {
    const [found] = await this.views(tx, orgId, eq(branch.id, id));
    if (!found) throw notFound();
    return found;
  }

  private async views(tx: Tx, orgId: string, where: SQL | undefined): Promise<BranchView[]> {
    // The id is a time-ordered UUID, so the branch made at sign-up comes first.
    const rows = await tx.select().from(branch).where(and(eq(branch.orgId, orgId), where)).orderBy(asc(branch.id));
    if (rows.length === 0) return [];
    const counters = await tx
      .select({ branchId: terminal.branchId, n: count() })
      .from(terminal)
      .where(and(eq(terminal.orgId, orgId), ne(terminal.status, 'deactivated')))
      .groupBy(terminal.branchId);
    const [first] = await tx.select({ id: branch.id }).from(branch).where(eq(branch.orgId, orgId)).orderBy(asc(branch.id)).limit(1);
    return rows.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      nameTa: b.nameTa,
      address: (b.address ?? {}) as BranchAddress,
      stateCode: b.stateCode,
      fssaiNumber: b.fssaiNumber,
      invoicePrefix: b.invoicePrefix,
      status: b.status === 'closed' ? 'closed' : 'open',
      closedAt: b.closedAt,
      counters: Number(counters.find((c) => c.branchId === b.id)?.n ?? 0),
      first: b.id === first?.id,
    }));
  }
}
