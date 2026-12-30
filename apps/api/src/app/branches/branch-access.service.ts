import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { branch, membership, terminal, type TenantContext, type Tx } from '@webshopify-one/core';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { NOWHERE, inScope, narrow, scopeOf, type BranchScope } from './branch-rules';

/**
 * Where a caller may act inside the shop (Multi-Tenant-Architecture §4, ADR-019).
 *
 * Row-level security fences one shop from another. Inside a shop, a person's
 * membership may list the branches they work at, and a counter belongs to one
 * branch. Every service that reads or writes something kept by branch (stock,
 * counts, purchase bills, counters) asks here, so the rule is written once:
 *
 *   - a list without a branch shows the caller's branches only;
 *   - naming a branch one does not work at is refused (403 BRANCH_NOT_ALLOWED);
 *   - an entry at a branch also needs the branch to be open (409 BRANCH_CLOSED).
 */
@Injectable()
export class BranchAccessService {
  /** The branches the caller may act at: an owner and an unlisted member everywhere, a listed member there, a counter at its own branch. */
  async scope(tx: Tx, ctx: TenantContext): Promise<BranchScope> {
    let scope: BranchScope | null = null;
    if (ctx.userId) {
      const [m] = await tx
        .select({ role: membership.role, branchScope: membership.branchScope })
        .from(membership)
        .where(and(eq(membership.orgId, ctx.orgId), eq(membership.userId, ctx.userId), eq(membership.status, 'active')));
      scope = m ? scopeOf(m.role, m.branchScope ?? []) : NOWHERE;
    }
    if (ctx.terminalId) {
      const [t] = await tx
        .select({ branchId: terminal.branchId })
        .from(terminal)
        .where(and(eq(terminal.id, ctx.terminalId), eq(terminal.orgId, ctx.orgId)));
      const own: BranchScope = t ? { all: false, ids: [t.branchId] } : NOWHERE;
      scope = scope ? narrow(scope, own) : own;
    }
    return scope ?? NOWHERE;
  }

  /** Refuse a branch the caller does not work at. */
  async require(tx: Tx, ctx: TenantContext, branchId: string): Promise<void> {
    if (!inScope(await this.scope(tx, ctx), branchId)) throw notAllowed();
  }

  /**
   * For a list: the branches to show. With a branch named, that one (refused if
   * the caller does not work there); without, null for a caller who works
   * everywhere and their own list otherwise.
   */
  async within(tx: Tx, ctx: TenantContext, branchId?: string): Promise<readonly string[] | null> {
    const scope = await this.scope(tx, ctx);
    if (branchId) {
      if (!inScope(scope, branchId)) throw notAllowed();
      return [branchId];
    }
    return scope.all ? null : scope.ids;
  }

  /** The condition for `column` that keeps a list to `ids` (from `within`); nothing to add when the caller works everywhere. */
  condition(column: PgColumn, ids: readonly string[] | null): SQL | undefined {
    if (ids === null) return undefined;
    return ids.length === 0 ? sql`false` : inArray(column, [...ids]);
  }

  /**
   * For an entry at a branch (a stock entry, a count, a purchase bill, a new
   * counter): the caller works there, the branch exists and is open. The branch
   * is held until the transaction ends, so an entry and the closing of its
   * branch wait for each other and a closed branch never receives one.
   */
  async forEntry(tx: Tx, ctx: TenantContext, branchId: string): Promise<{ id: string; stateCode: string }> {
    await this.require(tx, ctx, branchId);
    const [b] = await tx
      .select({ id: branch.id, stateCode: branch.stateCode, status: branch.status })
      .from(branch)
      .where(and(eq(branch.id, branchId), eq(branch.orgId, ctx.orgId)))
      .for('share');
    if (!b) throw new NotFoundException({ message: 'Branch not found', code: 'BRANCH_NOT_FOUND' });
    if (b.status !== 'open') throw new ConflictException({ message: 'This branch is closed: open it again before entering anything for it', code: 'BRANCH_CLOSED' });
    return { id: b.id, stateCode: b.stateCode };
  }
}

const notAllowed = () => new ForbiddenException({ message: 'You do not work at this branch', code: 'BRANCH_NOT_ALLOWED' });
