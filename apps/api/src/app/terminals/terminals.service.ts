import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  deviceSession,
  terminal,
  terminalRegistration,
  withTenant,
  withoutTenant,
  type DbHandle,
  type TenantContext,
} from '@webshopify-one/core';
import { and, count, eq, isNull, ne } from 'drizzle-orm';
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

  /** Owner or manager creates a pending terminal (within the plan's limit) and receives its one-time registration code. */
  async create(ctx: TenantContext, input: CreateTerminalInput) {
    await this.permissions.require(ctx, 'core.terminal.manage');
    const code = newRegistrationCode();
    const expiresAt = new Date(Date.now() + TTL.registrationMs);
    const created = await withTenant(this.handle.db, ctx, async (tx) => {
      // The caller works at this branch and it is open: a closed branch gets no new counter.
      await this.access.forEntry(tx, ctx, input.branchId);

      const [{ n: activeCount }] = await tx
        .select({ n: count() })
        .from(terminal)
        .where(and(eq(terminal.branchId, input.branchId), ne(terminal.status, 'deactivated')));
      await this.entitlements.requireBelowLimit(tx, ctx, 'POS', 'terminals_per_branch', Number(activeCount));

      const [t] = await tx
        .insert(terminal)
        .values({ orgId: ctx.orgId, branchId: input.branchId, code: input.code, name: input.name })
        .returning();
      await tx.insert(terminalRegistration).values({
        orgId: ctx.orgId,
        terminalId: t.id,
        codeHash: hashSecret(this.secret, normaliseRegistrationCode(code)),
        createdBy: ctx.userId,
        expiresAt,
      });
      await this.audit.record(tx, ctx, {
        entity: 'terminal',
        entityId: t.id,
        action: 'create',
        after: { branchId: t.branchId, code: t.code, name: t.name },
      });
      return t;
    });
    return { terminal: created, registrationCode: code, registrationExpiresAt: expiresAt };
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
