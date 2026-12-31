import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  deviceSession,
  terminal,
  terminalRegistration,
  withTenant,
  withoutTenant,
  type DbHandle,
  type TenantContext,
  type Tx,
} from '@webshopify-one/core';
import { and, count, eq, isNull, ne, or } from 'drizzle-orm';
import { PermissionsService } from '../auth/permissions.service';
import { BranchAccessService } from '../branches/branch-access.service';
import { TTL, hashSecret, newRegistrationCode, newToken, normaliseRegistrationCode } from '../auth/tokens';
import { DB } from '../db/db.module';
import { AuditService } from '../platform/audit.service';
import { EntitlementsService } from '../platform/entitlements.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** It stands in every bill number beside the branch's prefix, which leaves room for two (Offline-Sync-Architecture §5). */
const CODE = /^[A-Z0-9]{1,2}$/;

export interface CreateTerminalInput {
  branchId: string;
  code: string;
  name: string;
}

export function parseCreateTerminal(body: unknown): CreateTerminalInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const branchId = typeof b['branchId'] === 'string' ? b['branchId'] : '';
  const code = typeof b['code'] === 'string' ? b['code'].trim().toUpperCase() : '';
  const name = typeof b['name'] === 'string' ? b['name'].trim() : '';
  const errors: Array<{ field: string; message: string }> = [];
  if (!UUID.test(branchId)) errors.push({ field: 'branchId', message: 'Branch id (UUID) is required' });
  if (!CODE.test(code)) errors.push({ field: 'code', message: 'One or two letters or digits, for example T1' });
  if (!name || name.length > 80) errors.push({ field: 'name', message: 'Required, up to 80 characters' });
  if (errors.length) throw new BadRequestException({ message: 'Validation failed', errors });
  return { branchId, code, name };
}

const DIGITS = '123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** The code after this one that no counter of the branch has or had: K2 after K1, then the rest of the K's, then any other. */
export function nextCode(code: string, taken: ReadonlySet<string>): string | null {
  const first = /^[A-Z]/.exec(code)?.[0] ?? 'T';
  const own = [...DIGITS].map((d) => first + d);
  const after = own.slice(own.indexOf(code) + 1);
  return [...after, ...own, ...[...LETTERS].flatMap((l) => [...DIGITS].map((d) => l + d))].find((c) => !taken.has(c)) ?? null;
}

@Injectable()
export class TerminalsService {
  private readonly secret: string;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly permissions: PermissionsService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly access: BranchAccessService,
    config: ConfigService,
  ) {
    this.secret = config.getOrThrow<string>('AUTH_SECRET');
  }

  /** Counters of a branch that take a place in the plan. One that is to follow another takes that one's when it joins. */
  private async inUse(tx: Tx, branchId: string, but?: string): Promise<number> {
    const [{ n }] = await tx
      .select({ n: count() })
      .from(terminal)
      .where(and(eq(terminal.branchId, branchId), ne(terminal.status, 'deactivated'), or(ne(terminal.status, 'pending'), isNull(terminal.replacesId)), but ? ne(terminal.id, but) : undefined));
    return Number(n);
  }

  /**
   * A new PC for a counter: a counter of its own with the next free code, so that its bill numbers cannot meet those the old
   * PC gave out and did not send (ADR-028). The old one works until the new one has joined.
   */
  async replace(ctx: TenantContext, id: string) {
    await this.permissions.require(ctx, 'core.terminal.manage');
    if (!UUID.test(id)) throw new BadRequestException('terminal id must be a UUID');
    return withTenant(this.handle.db, ctx, async (tx) => {
      // Held until this is done: two asked for at once come one after the other.
      const [old] = await tx.select().from(terminal).where(and(eq(terminal.id, id), eq(terminal.orgId, ctx.orgId))).for('update');
      if (!old) throw new NotFoundException('Terminal not found');
      await this.access.forEntry(tx, ctx, old.branchId);
      if (old.status === 'deactivated') throw new ConflictException({ message: 'This counter was removed; add a new one', code: 'COUNTER_REMOVED' });
      // An earlier try whose code was not used.
      await tx.update(terminal).set({ status: 'deactivated', updatedAt: new Date() }).where(and(eq(terminal.replacesId, old.id), eq(terminal.status, 'pending')));
      const taken = new Set((await tx.select({ code: terminal.code }).from(terminal).where(eq(terminal.branchId, old.branchId))).map((t) => t.code));
      const code = nextCode(old.code, taken);
      if (!code) throw new ConflictException({ message: 'No counter code is left at this branch', code: 'NO_CODE_LEFT' });
      return this.pending(tx, ctx, { branchId: old.branchId, code, name: old.name }, old.id);
    });
  }

  private async pending(tx: Tx, ctx: TenantContext, input: CreateTerminalInput, replacesId: string | null) {
    const code = newRegistrationCode();
    const expiresAt = new Date(Date.now() + TTL.registrationMs);
    const [t] = await tx.insert(terminal).values({ orgId: ctx.orgId, branchId: input.branchId, code: input.code, name: input.name, replacesId }).returning();
    await tx.insert(terminalRegistration).values({ orgId: ctx.orgId, terminalId: t.id, codeHash: hashSecret(this.secret, normaliseRegistrationCode(code)), createdBy: ctx.userId, expiresAt });
    await this.audit.record(tx, ctx, { entity: 'terminal', entityId: t.id, action: 'create', after: { branchId: t.branchId, code: t.code, name: t.name, ...(replacesId ? { replaces: replacesId } : {}) } });
    return { terminal: t, registrationCode: code, registrationExpiresAt: expiresAt };
  }

  /** Owner or manager creates a pending terminal (within the plan's limit) and receives its one-time registration code. */
  async create(ctx: TenantContext, input: CreateTerminalInput) {
    await this.permissions.require(ctx, 'core.terminal.manage');
    return withTenant(this.handle.db, ctx, async (tx) => {
      // The caller works at this branch and it is open: a closed branch gets no new counter.
      await this.access.forEntry(tx, ctx, input.branchId);
      await this.entitlements.requireBelowLimit(tx, ctx, 'POS', 'terminals_per_branch', await this.inUse(tx, input.branchId));
      return this.pending(tx, ctx, input, null);
    });
  }

  /** The counters of the branches the caller works at. */
  async list(ctx: TenantContext) {
    return withTenant(this.handle.db, ctx, async (tx) => {
      const here = this.access.condition(terminal.branchId, await this.access.within(tx, ctx));
      return tx.select().from(terminal).where(and(eq(terminal.orgId, ctx.orgId), here));
    });
  }

  /** A device redeems its registration code and receives a device token. No sign-in: the code is the credential. */
  async register(body: unknown) {
    const b = (body ?? {}) as Record<string, unknown>;
    const code = typeof b['code'] === 'string' ? normaliseRegistrationCode(b['code']) : '';
    const devicePublicKey = typeof b['devicePublicKey'] === 'string' && b['devicePublicKey'].length <= 4000 ? b['devicePublicKey'] : '';
    const appVersion = typeof b['appVersion'] === 'string' ? b['appVersion'].slice(0, 40) : undefined;
    if (code.length !== 8) throw new BadRequestException('code must be the eight-character registration code');
    if (!devicePublicKey) throw new BadRequestException('devicePublicKey is required');

    const codeHash = hashSecret(this.secret, code);
    const registration = await withoutTenant(this.handle.db, async (tx) => {
      const [r] = await tx.select().from(terminalRegistration).where(eq(terminalRegistration.codeHash, codeHash));
      return r;
    });
    if (!registration || registration.usedAt || registration.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Registration code is invalid, used or expired');
    }

    const token = newToken();
    const expiresAt = new Date(Date.now() + TTL.deviceSessionMs);
    const ctx: TenantContext = { orgId: registration.orgId, terminalId: registration.terminalId };
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [t] = await tx
        .update(terminal)
        .set({ devicePublicKey, appVersion, status: 'active', updatedAt: new Date() })
        .where(and(eq(terminal.id, registration.terminalId), eq(terminal.status, 'pending')))
        .returning();
      if (!t) throw new ForbiddenException('Terminal is not pending registration');
      if (t.replacesId) {
        const [old] = await tx.update(terminal).set({ status: 'deactivated', updatedAt: new Date() }).where(and(eq(terminal.id, t.replacesId), ne(terminal.status, 'deactivated'))).returning();
        if (old) {
          await tx.update(deviceSession).set({ revokedAt: new Date() }).where(and(eq(deviceSession.terminalId, old.id), isNull(deviceSession.revokedAt)));
          await this.audit.record(tx, ctx, { entity: 'terminal', entityId: old.id, action: 'deactivate', reason: `replaced by ${t.code}`, after: { status: old.status } });
          // The old one was removed meanwhile, and its place may have gone to another.
        } else await this.entitlements.requireBelowLimit(tx, ctx, 'POS', 'terminals_per_branch', await this.inUse(tx, t.branchId, t.id));
      }
      await tx.update(terminalRegistration).set({ usedAt: new Date() }).where(eq(terminalRegistration.id, registration.id));
      await tx.insert(deviceSession).values({ orgId: registration.orgId, terminalId: t.id, tokenHash: hashSecret(this.secret, token), expiresAt });
      await this.audit.record(tx, ctx, {
        entity: 'terminal',
        entityId: t.id,
        action: 'register',
        after: { appVersion: t.appVersion, channel: t.channel },
      });
      return { terminalId: t.id, orgId: t.orgId, branchId: t.branchId, channel: t.channel, deviceToken: token, expiresAt };
    });
  }

  /** Deactivate a terminal and revoke its device credentials; unsynced data stays on the device for recovery. */
  async deactivate(ctx: TenantContext, terminalId: string, reason?: string) {
    if (!UUID.test(terminalId)) throw new BadRequestException('terminal id must be a UUID');
    await this.permissions.require(ctx, 'core.terminal.manage');
    return withTenant(this.handle.db, ctx, async (tx) => {
      const [found] = await tx.select({ branchId: terminal.branchId }).from(terminal).where(and(eq(terminal.id, terminalId), eq(terminal.orgId, ctx.orgId)));
      if (!found) throw new NotFoundException('Terminal not found');
      await this.access.require(tx, ctx, found.branchId);
      const [t] = await tx
        .update(terminal)
        .set({ status: 'deactivated', updatedAt: new Date() })
        .where(and(eq(terminal.id, terminalId), eq(terminal.orgId, ctx.orgId)))
        .returning();
      if (!t) throw new NotFoundException('Terminal not found');
      await tx
        .update(deviceSession)
        .set({ revokedAt: new Date() })
        .where(and(eq(deviceSession.terminalId, terminalId), isNull(deviceSession.revokedAt)));
      await this.audit.record(tx, ctx, {
        entity: 'terminal',
        entityId: t.id,
        action: 'deactivate',
        reason,
        after: { status: t.status },
      });
      return { terminal: t };
    });
  }
}
