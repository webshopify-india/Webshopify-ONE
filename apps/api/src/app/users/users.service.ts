import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { branch, membership, organisation, user, withTenant, type DbHandle, type TenantContext, type Tx } from '@webshopify-one/core';
import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { normalisePhone } from '../auth/auth.service';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { inScope, mayGrant, scopeOf } from '../branches/branch-rules';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { EntitlementsService } from '../platform/entitlements.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import type { DeviceContext } from '../tenant/tenant-context';
import { PIN_POLICY, generatePin, hashPin, pinRejection, verifyPin } from './pin';
import { canManageRole, isRole, type Role } from './roles';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One person's access to the organisation, as the People page shows it. */
export interface PersonRow {
  membershipId: string;
  userId: string;
  name: string;
  phone: string | null;
  role: Role;
  branchScope: string[];
  status: string;
  pinSet: boolean;
  pinLockedUntil: Date | null;
  createdAt: Date;
}

export interface InviteInput {
  name: string;
  phone: string;
  role: Role;
  branchScope: string[];
}

export interface UpdateInput {
  role?: Role;
  branchScope?: string[];
  status?: 'active' | 'suspended';
}

/** Validation of the invite body: field errors in one answer, like the organisation signup. */
export function parseInvite(body: unknown): InviteInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const errors: Array<{ field: string; message: string }> = [];
  const name = typeof b['name'] === 'string' ? b['name'].trim() : '';
  if (!name || name.length > 120) errors.push({ field: 'name', message: 'Required, up to 120 characters' });
  let phone = '';
  try {
    phone = normalisePhone(b['phone']);
  } catch {
    errors.push({ field: 'phone', message: 'Ten-digit Indian mobile number' });
  }
  const role = b['role'];
  if (!isRole(role)) errors.push({ field: 'role', message: 'owner, manager, cashier, accountant or staff' });
  const branchScope = parseBranchScope(b['branchScope'], errors);
  if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
  return { name, phone, role: role as Role, branchScope };
}

export function parseUpdate(body: unknown): UpdateInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const errors: Array<{ field: string; message: string }> = [];
  const patch: UpdateInput = {};
  if (b['role'] !== undefined) {
    if (!isRole(b['role'])) errors.push({ field: 'role', message: 'owner, manager, cashier, accountant or staff' });
    else patch.role = b['role'];
  }
  if (b['branchScope'] !== undefined) patch.branchScope = parseBranchScope(b['branchScope'], errors);
  if (b['status'] !== undefined) {
    if (b['status'] !== 'active' && b['status'] !== 'suspended') errors.push({ field: 'status', message: 'active or suspended' });
    else patch.status = b['status'];
  }
  if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
  if (Object.keys(patch).length === 0) throw new BadRequestException({ message: 'Nothing to update', errors: [] });
  return patch;
}

function parseBranchScope(value: unknown, errors: Array<{ field: string; message: string }>): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !UUID.test(v))) {
    errors.push({ field: 'branchScope', message: 'List of branch ids; empty means all branches' });
    return [];
  }
  return [...new Set(value as string[])];
}

@Injectable()
export class UsersService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionsService,
    private readonly access: BranchAccessService,
  ) {}

  /** Everyone with access to the organisation. Managers may look (core.user.view); owners see all. */
  async list(ctx: TenantContext): Promise<PersonRow[]> {
    await this.permissions.require(ctx, 'core.user.view');
    return withTenant(this.handle.db, ctx, (tx) => this.rows(tx, ctx.orgId));
  }

  /** Give a person access by phone. The account is created if the number is new; the name is kept if it exists. */
  async invite(ctx: TenantContext, input: InviteInput): Promise<PersonRow> {
    await this.permissions.require(ctx, 'core.user.manage');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const actor = await this.actor(tx, ctx);
      if (!canManageRole(actor.role, input.role)) {
        throw new ForbiddenException({ message: `A ${actor.role} cannot give the ${input.role} role`, code: 'ROLE_NOT_ALLOWED' });
      }
      await this.assertBranches(tx, ctx.orgId, input.branchScope);
      await this.assertMayGrant(tx, ctx, input.branchScope);

      const [{ n: activeCount }] = await tx.select({ n: count() }).from(membership).where(and(eq(membership.orgId, ctx.orgId), eq(membership.status, 'active')));
      await this.entitlements.requireBelowLimit(tx, ctx, 'ADMIN', 'users', Number(activeCount));

      const [org] = await tx.select({ defaultLanguage: organisation.defaultLanguage }).from(organisation).where(eq(organisation.id, ctx.orgId));
      const [person] = await tx
        .insert(user)
        .values({ phone: input.phone, name: input.name, preferredLanguage: org?.defaultLanguage ?? 'ta' })
        .onConflictDoUpdate({
          target: user.phone,
          set: { updatedAt: new Date(), name: sql`CASE WHEN ${user.name} = '' THEN excluded.name ELSE ${user.name} END` },
        })
        .returning();

      const [existing] = await tx.select().from(membership).where(and(eq(membership.orgId, ctx.orgId), eq(membership.userId, person.id)));
      if (existing && existing.status === 'active') {
        throw new ConflictException({ message: 'This number already has access to the organisation', code: 'ALREADY_MEMBER' });
      }
      let row: typeof membership.$inferSelect;
      if (existing) {
        // Re-invite: a suspended person comes back with the new role and scope.
        [row] = await tx
          .update(membership)
          .set({ role: input.role, branchScope: input.branchScope, status: 'active', invitedBy: ctx.userId, updatedAt: new Date() })
          .where(eq(membership.id, existing.id))
          .returning();
        await this.audit.record(tx, ctx, {
          entity: 'membership',
          entityId: row.id,
          action: 'update',
          before: { role: existing.role, branchScope: existing.branchScope, status: existing.status },
          after: { role: row.role, branchScope: row.branchScope, status: row.status },
        });
      } else {
        [row] = await tx
          .insert(membership)
          .values({ orgId: ctx.orgId, userId: person.id, role: input.role, branchScope: input.branchScope, invitedBy: ctx.userId })
          .returning();
        await this.audit.record(tx, ctx, {
          entity: 'membership',
          entityId: row.id,
          action: 'create',
          after: { userId: person.id, role: row.role, branchScope: row.branchScope },
        });
      }
      return this.row(tx, ctx.orgId, row.id);
    });
  }

  /** Change a person's role, branches or status. Nobody changes their own access; the shop always keeps an owner. */
  async update(ctx: TenantContext, membershipId: string, patch: UpdateInput): Promise<PersonRow> {
    if (!UUID.test(membershipId)) throw new BadRequestException('membership id must be a UUID');
    await this.permissions.require(ctx, 'core.user.manage');
    // A read-only account can still take access away (ADR-012): suspending a person is allowed, any other change is not.
    const onlySuspends = patch.status === 'suspended' && patch.role === undefined && patch.branchScope === undefined;
    if (!onlySuspends) await this.subscriptions.requireWrite(ctx);
    return withTenant(this.handle.db, ctx, async (tx) => {
      const actor = await this.actor(tx, ctx);
      const [target] = await tx.select().from(membership).where(and(eq(membership.id, membershipId), eq(membership.orgId, ctx.orgId)));
      if (!target) throw new NotFoundException({ message: 'Person not found in this organisation', code: 'MEMBER_NOT_FOUND' });
      if (target.userId === ctx.userId) {
        throw new BadRequestException({ message: 'Ask another owner to change your own access', code: 'SELF_CHANGE' });
      }
      if (!canManageRole(actor.role, target.role) || (patch.role && !canManageRole(actor.role, patch.role))) {
        throw new ForbiddenException({ message: `A ${actor.role} cannot change this person's access`, code: 'ROLE_NOT_ALLOWED' });
      }
      const losesOwner = target.role === 'owner' && target.status === 'active' && ((patch.role && patch.role !== 'owner') || patch.status === 'suspended');
      if (losesOwner) {
        const [{ n }] = await tx
          .select({ n: count() })
          .from(membership)
          .where(and(eq(membership.orgId, ctx.orgId), eq(membership.role, 'owner'), eq(membership.status, 'active'), ne(membership.id, target.id)));
        if (Number(n) === 0) throw new ConflictException({ message: 'The organisation needs at least one owner', code: 'LAST_OWNER' });
      }
      if (patch.branchScope) await this.assertBranches(tx, ctx.orgId, patch.branchScope);
      // Someone limited to branches changes only people of those branches, and leaves them within those branches.
      await this.assertMayGrant(tx, ctx, target.branchScope ?? []);
      if (patch.branchScope) await this.assertMayGrant(tx, ctx, patch.branchScope);

      const [row] = await tx
        .update(membership)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(membership.id, target.id))
        .returning();
      await this.audit.record(tx, ctx, {
        entity: 'membership',
        entityId: row.id,
        action: 'update',
        before: { role: target.role, branchScope: target.branchScope, status: target.status },
        after: { role: row.role, branchScope: row.branchScope, status: row.status },
      });
      return this.row(tx, ctx.orgId, row.id);
    });
  }

  /** Set or reset a person's counter PIN. A generated PIN is returned once; a chosen one must pass the policy. */
  async setPin(ctx: TenantContext, membershipId: string, body: Record<string, unknown>): Promise<{ membershipId: string; generated: boolean; pin?: string }> {
    if (!UUID.test(membershipId)) throw new BadRequestException('membership id must be a UUID');
    await this.permissions.require(ctx, 'core.user.manage');
    const chosen = body['pin'];
    if (chosen !== undefined && typeof chosen !== 'string') throw new BadRequestException({ message: 'pin must be a string of digits', code: 'PIN_WEAK' });
    const reason = typeof chosen === 'string' ? pinRejection(chosen) : undefined;
    if (reason) throw new BadRequestException({ message: `PIN rejected: ${reason}`, code: 'PIN_WEAK', reason });
    const pin = typeof chosen === 'string' ? chosen : generatePin();

    return withTenant(this.handle.db, ctx, async (tx) => {
      const actor = await this.actor(tx, ctx);
      const [target] = await tx.select().from(membership).where(and(eq(membership.id, membershipId), eq(membership.orgId, ctx.orgId)));
      if (!target) throw new NotFoundException({ message: 'Person not found in this organisation', code: 'MEMBER_NOT_FOUND' });
      if (!canManageRole(actor.role, target.role)) {
        throw new ForbiddenException({ message: `A ${actor.role} cannot set this person's PIN`, code: 'ROLE_NOT_ALLOWED' });
      }
      await this.assertMayGrant(tx, ctx, target.branchScope ?? []);
      if (target.status !== 'active') throw new ConflictException({ message: 'Reactivate the person before setting a PIN', code: 'MEMBER_SUSPENDED' });
      await tx
        .update(membership)
        .set({ pinHash: hashPin(pin), pinSetAt: new Date(), pinFailedAttempts: 0, pinLockedUntil: null, updatedAt: new Date() })
        .where(eq(membership.id, target.id));
      await this.audit.record(tx, ctx, { entity: 'membership', entityId: target.id, action: 'pin.set', after: { generated: chosen === undefined } });
      return { membershipId: target.id, generated: chosen === undefined, ...(chosen === undefined ? { pin } : {}) };
    });
  }

  /** A counter device unlocks a staff identity with a PIN. Five wrong attempts lock the PIN for fifteen minutes. */
  async verifyPin(device: DeviceContext, membershipId: unknown, pinInput: unknown) {
    if (typeof membershipId !== 'string' || !UUID.test(membershipId)) throw new BadRequestException('membershipId is required');
    const pin = typeof pinInput === 'string' ? pinInput.replace(/\s/g, '') : '';
    if (!/^[0-9]{4,6}$/.test(pin)) throw new BadRequestException('pin must be four to six digits');
    const ctx: TenantContext = { orgId: device.orgId, terminalId: device.terminalId };

    // The failure counter must survive the refusal, so the transaction returns an outcome and the throw happens after commit.
    type Outcome =
      | { kind: 'ok'; identity: { membershipId: string; userId: string; name: string; role: Role; branchScope: string[] } }
      | { kind: 'wrong'; attemptsLeft: number }
      | { kind: 'locked'; lockedUntil: Date };
    const outcome = await withTenant(this.handle.db, ctx, async (tx): Promise<Outcome> => {
      const [m] = await tx
        .select({ membership, name: user.name })
        .from(membership)
        .innerJoin(user, eq(user.id, membership.userId))
        .where(and(eq(membership.id, membershipId), eq(membership.orgId, device.orgId)));
      if (!m) throw new NotFoundException({ message: 'Person not found in this organisation', code: 'MEMBER_NOT_FOUND' });
      const row = m.membership;
      if (row.status !== 'active') throw new ForbiddenException({ message: 'Access has been suspended', code: 'MEMBER_SUSPENDED' });
      // The same rule as everywhere else (ADR-019): an owner works at every branch, whatever their list says.
      if (!inScope(scopeOf(row.role, row.branchScope ?? []), device.branchId)) {
        throw new ForbiddenException({ message: 'This person does not work at this branch', code: 'BRANCH_NOT_ALLOWED' });
      }
      const now = Date.now();
      if (row.pinLockedUntil && row.pinLockedUntil.getTime() > now) return { kind: 'locked', lockedUntil: row.pinLockedUntil };
      if (!row.pinHash) throw new ForbiddenException({ message: 'No PIN set for this person', code: 'PIN_NOT_SET' });

      if (verifyPin(pin, row.pinHash)) {
        if (row.pinFailedAttempts > 0 || row.pinLockedUntil) {
          await tx.update(membership).set({ pinFailedAttempts: 0, pinLockedUntil: null }).where(eq(membership.id, row.id));
        }
        return { kind: 'ok', identity: { membershipId: row.id, userId: row.userId, name: m.name, role: row.role, branchScope: row.branchScope } };
      }

      const attempts = row.pinFailedAttempts + 1;
      const locked = attempts >= PIN_POLICY.maxFailedAttempts;
      const lockedUntil = locked ? new Date(now + PIN_POLICY.lockMinutes * 60_000) : null;
      await tx.update(membership).set({ pinFailedAttempts: locked ? 0 : attempts, pinLockedUntil: lockedUntil }).where(eq(membership.id, row.id));
      if (locked && lockedUntil) {
        await this.audit.record(tx, ctx, { entity: 'membership', entityId: row.id, action: 'pin.locked', reason: `${attempts} wrong attempts`, after: { lockedUntil } });
        return { kind: 'locked', lockedUntil };
      }
      return { kind: 'wrong', attemptsLeft: PIN_POLICY.maxFailedAttempts - attempts };
    });

    if (outcome.kind === 'ok') return outcome.identity;
    if (outcome.kind === 'locked') {
      throw new HttpException({ statusCode: 423, message: 'PIN locked after too many wrong attempts', code: 'PIN_LOCKED', lockedUntil: outcome.lockedUntil }, 423);
    }
    throw new HttpException({ statusCode: 401, message: 'Wrong PIN', code: 'PIN_WRONG', attemptsLeft: outcome.attemptsLeft }, 401);
  }

  // ---- helpers ---------------------------------------------------------------

  private async actor(tx: Tx, ctx: TenantContext): Promise<{ id: string; role: Role }> {
    if (!ctx.userId) throw new ForbiddenException('People are managed by signed-in owners and managers');
    const [m] = await tx
      .select({ id: membership.id, role: membership.role })
      .from(membership)
      .where(and(eq(membership.orgId, ctx.orgId), eq(membership.userId, ctx.userId), eq(membership.status, 'active')));
    if (!m) throw new ForbiddenException('No active membership in this organisation');
    return m;
  }

  /** Nobody hands out, or reaches into, more than they hold: a person limited to branches deals with access to those branches only (ADR-019). */
  private async assertMayGrant(tx: Tx, ctx: TenantContext, branchScope: readonly string[]): Promise<void> {
    if (!mayGrant(await this.access.scope(tx, ctx), branchScope)) {
      throw new ForbiddenException({ message: 'You can give and change access only for the branches you work at', code: 'BRANCH_NOT_ALLOWED' });
    }
  }

  private async assertBranches(tx: Tx, orgId: string, branchScope: string[]): Promise<void> {
    if (branchScope.length === 0) return;
    const found = await tx.select({ id: branch.id }).from(branch).where(and(eq(branch.orgId, orgId), inArray(branch.id, branchScope)));
    if (found.length !== branchScope.length) {
      throw new BadRequestException({ message: 'Validation failed', errors: [{ field: 'branchScope', message: 'Unknown branch in this organisation' }] });
    }
  }

  private async rows(tx: Tx, orgId: string, membershipId?: string): Promise<PersonRow[]> {
    const rows = await tx
      .select({
        membershipId: membership.id,
        userId: membership.userId,
        name: user.name,
        phone: user.phone,
        role: membership.role,
        branchScope: membership.branchScope,
        status: membership.status,
        pinSetAt: membership.pinSetAt,
        pinLockedUntil: membership.pinLockedUntil,
        createdAt: membership.createdAt,
      })
      .from(membership)
      .innerJoin(user, eq(user.id, membership.userId))
      .where(membershipId ? and(eq(membership.orgId, orgId), eq(membership.id, membershipId)) : eq(membership.orgId, orgId))
      .orderBy(asc(membership.createdAt));
    return rows.map(({ pinSetAt, pinLockedUntil, ...r }) => ({
      ...r,
      pinSet: Boolean(pinSetAt),
      pinLockedUntil: pinLockedUntil && pinLockedUntil.getTime() > Date.now() ? pinLockedUntil : null,
    }));
  }

  private async row(tx: Tx, orgId: string, membershipId: string): Promise<PersonRow> {
    const [row] = await this.rows(tx, orgId, membershipId);
    return row;
  }
}
