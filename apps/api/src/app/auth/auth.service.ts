import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  deviceSession,
  membership,
  organisation,
  otpChallenge,
  session,
  terminal,
  user,
  withTenant,
  withoutTenant,
  type DbHandle,
  type Tx,
} from '@webshopify-one/core';
import { and, count, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { DB } from '../db/db.module';
import { type MembershipSummary, type RequestPrincipal } from '../tenant/tenant-context';
import { OTP_SENDER, type OtpSender } from './otp-sender';
import { LIMITS, TTL, hashSecret, newOtpCode, newToken, secretsEqual } from './tokens';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHONE = /^[6-9][0-9]{9}$/;
/** Why a sign-in code was not accepted, as the person is told. */
const REFUSALS = {
  expired: 'Code expired or already used; request a new one',
  attempts: 'Too many attempts; request a new code',
  incorrect: 'Incorrect code',
} as const;

export interface PublicUser {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  preferredLanguage: string;
}

export interface SignedIn {
  token: string;
  expiresAt: Date;
  user: PublicUser;
  memberships: Array<MembershipSummary & { tradeName: string; tradeNameTa: string | null; defaultLanguage: string }>;
}

/** Indian mobile number: digits only, optional +91 or leading 0 removed. */
export function normalisePhone(input: unknown): string {
  if (typeof input !== 'string') throw new BadRequestException('phone is required');
  let digits = input.replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (!PHONE.test(digits)) throw new BadRequestException('phone must be a ten-digit Indian mobile number');
  return digits;
}

function publicUser(row: typeof user.$inferSelect): PublicUser {
  return { id: row.id, name: row.name, phone: row.phone, email: row.email, preferredLanguage: row.preferredLanguage };
}

/** Tamil and English are the product's two equal languages. */
function isLanguage(value: unknown): value is 'ta' | 'en' {
  return value === 'ta' || value === 'en';
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly secret: string;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(OTP_SENDER) private readonly otpSender: OtpSender,
    config: ConfigService,
  ) {
    this.secret = config.getOrThrow<string>('AUTH_SECRET');
  }

  /** Step one of sign-in: create a challenge and send the code. */
  async requestOtp(phoneInput: unknown, requestIp?: string) {
    const phone = normalisePhone(phoneInput);
    const since = new Date(Date.now() - 60 * 60 * 1000);
    const challenge = await withoutTenant(this.handle.db, async (tx) => {
      // One request at a time for a number: requests that arrive together are counted one after another,
      // so the hourly limit holds for a burst as well. The lock is let go when the transaction ends.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`otp:${phone}`}, 0))`);
      const [recent] = await tx
        .select({ n: count() })
        .from(otpChallenge)
        .where(and(eq(otpChallenge.phone, phone), gt(otpChallenge.createdAt, since)));
      if (Number(recent?.n ?? 0) >= LIMITS.otpRequestsPerHour) {
        throw new HttpException('Too many codes requested for this number; try again later', HttpStatus.TOO_MANY_REQUESTS);
      }
      const code = newOtpCode();
      const [row] = await tx
        .insert(otpChallenge)
        .values({ phone, codeHash: hashSecret(this.secret, code), expiresAt: new Date(Date.now() + TTL.otpMs), requestIp })
        .returning({ id: otpChallenge.id, expiresAt: otpChallenge.expiresAt });
      return { row, code };
    });
    const delivery = await this.otpSender.send(phone, challenge.code);
    return { challengeId: challenge.row.id, expiresAt: challenge.row.expiresAt, channel: delivery.channel, devCode: delivery.devCode };
  }

  /** Step two: verify the code, create or find the person, open a session. */
  async verifyOtp(
    challengeId: unknown,
    codeInput: unknown,
    meta: { userAgent?: string; ip?: string; preferredLanguage?: unknown },
  ): Promise<SignedIn> {
    if (typeof challengeId !== 'string' || !UUID.test(challengeId)) throw new BadRequestException('challengeId is required');
    const code = typeof codeInput === 'string' ? codeInput.replace(/\s/g, '') : '';
    if (!/^[0-9]{6}$/.test(code)) throw new BadRequestException('code must be six digits');
    // A new account starts in the language the person signed up in; an existing preference is never overridden here.
    const preferredLanguage = isLanguage(meta.preferredLanguage) ? meta.preferredLanguage : undefined;

    // A refusal is returned from the transaction and thrown after it. Thrown inside, it would undo the
    // transaction and with it the count of this attempt: the limit of five would never be reached (ISS-045).
    const outcome = await withoutTenant(this.handle.db, async (tx): Promise<SignedIn | { refused: keyof typeof REFUSALS }> => {
      // The attempt is counted before the code is weighed, in one statement: guesses that arrive
      // together each take a count of their own, so a burst cannot outrun the limit.
      const [challenge] = await tx
        .update(otpChallenge)
        .set({ attempts: sql`${otpChallenge.attempts} + 1` })
        .where(and(eq(otpChallenge.id, challengeId), isNull(otpChallenge.consumedAt), gt(otpChallenge.expiresAt, new Date()), lt(otpChallenge.attempts, LIMITS.otpVerifyAttempts)))
        .returning();
      if (!challenge) {
        const [spent] = await tx
          .select({ id: otpChallenge.id })
          .from(otpChallenge)
          .where(and(eq(otpChallenge.id, challengeId), isNull(otpChallenge.consumedAt), gt(otpChallenge.expiresAt, new Date())));
        return { refused: spent ? 'attempts' : 'expired' };
      }
      if (!secretsEqual(challenge.codeHash, hashSecret(this.secret, code))) return { refused: 'incorrect' };
      // A code works once: of two right answers at the same moment, one signs in.
      const [used] = await tx
        .update(otpChallenge)
        .set({ consumedAt: new Date() })
        .where(and(eq(otpChallenge.id, challenge.id), isNull(otpChallenge.consumedAt)))
        .returning({ id: otpChallenge.id });
      if (!used) return { refused: 'expired' };

      const [person] = await tx
        .insert(user)
        .values({ phone: challenge.phone, name: '', ...(preferredLanguage ? { preferredLanguage } : {}) })
        .onConflictDoUpdate({ target: user.phone, set: { updatedAt: new Date() } })
        .returning();

      const token = newToken();
      const [opened] = await tx
        .insert(session)
        .values({
          userId: person.id,
          tokenHash: hashSecret(this.secret, token),
          userAgent: meta.userAgent?.slice(0, 300),
          ip: meta.ip,
          expiresAt: new Date(Date.now() + TTL.sessionMs),
        })
        .returning();

      const memberships = await this.membershipsWithNames(person.id);
      return { token, expiresAt: opened.expiresAt, user: publicUser(person), memberships };
    });
    if ('refused' in outcome) throw new UnauthorizedException(REFUSALS[outcome.refused]);
    return outcome;
  }

  async logout(sessionId: string): Promise<void> {
    await withoutTenant(this.handle.db, (tx) =>
      tx.update(session).set({ revokedAt: new Date() }).where(and(eq(session.id, sessionId), isNull(session.revokedAt))),
    );
  }

  /** Update the signed-in person's own name or preferred language. */
  async updateMe(userId: string, input: unknown): Promise<PublicUser> {
    const b = (input ?? {}) as Record<string, unknown>;
    const patch: Partial<typeof user.$inferInsert> = {};
    if (b['preferredLanguage'] !== undefined) {
      if (!isLanguage(b['preferredLanguage'])) throw new BadRequestException('preferredLanguage must be ta or en');
      patch.preferredLanguage = b['preferredLanguage'];
    }
    if (b['name'] !== undefined) {
      const name = typeof b['name'] === 'string' ? b['name'].trim() : '';
      if (!name || name.length > 120) throw new BadRequestException('name must be 1 to 120 characters');
      patch.name = name;
    }
    if (Object.keys(patch).length === 0) throw new BadRequestException('Nothing to update');
    const [updated] = await withoutTenant(this.handle.db, (tx) =>
      tx.update(user).set({ ...patch, updatedAt: new Date() }).where(eq(user.id, userId)).returning(),
    );
    if (!updated) throw new UnauthorizedException('Sign in required');
    return publicUser(updated);
  }

  /** The signed-in person and the organisations they belong to. */
  async me(userId: string) {
    const [person] = await withoutTenant(this.handle.db, (tx) => tx.select().from(user).where(eq(user.id, userId)));
    if (!person) throw new UnauthorizedException('Sign in required');
    return { user: publicUser(person), memberships: await this.membershipsWithNames(userId) };
  }

  // ---- request resolution -------------------------------------------------

  /** Resolve the caller from a session token (bearer or cookie) or a device token. */
  async resolve(input: { authorization?: string; cookieToken?: string; orgHeader?: string }): Promise<RequestPrincipal> {
    const header = input.authorization?.trim() ?? '';
    if (/^device\s+/i.test(header)) {
      return this.resolveDevice(header.replace(/^device\s+/i, '').trim());
    }
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : input.cookieToken;
    if (!token) return { kind: 'anonymous' };
    return this.resolveSession(token, input.orgHeader);
  }

  private async resolveSession(token: string, orgHeader?: string): Promise<RequestPrincipal> {
    const tokenHash = hashSecret(this.secret, token);
    const found = await withoutTenant(this.handle.db, async (tx) => {
      const [row] = await tx
        .select({ id: session.id, userId: session.userId, expiresAt: session.expiresAt, revokedAt: session.revokedAt, lastSeenAt: session.lastSeenAt })
        .from(session)
        .where(eq(session.tokenHash, tokenHash));
      if (!row || row.revokedAt || row.expiresAt.getTime() < Date.now()) return undefined;
      if (Date.now() - row.lastSeenAt.getTime() > 5 * 60 * 1000) {
        await tx.update(session).set({ lastSeenAt: new Date() }).where(eq(session.id, row.id));
      }
      return row;
    });
    if (!found) return { kind: 'anonymous' };

    const memberships = await this.membershipsOf(found.userId);
    let orgId: string | undefined;
    if (orgHeader) {
      if (!memberships.some((m) => m.orgId === orgHeader)) {
        // Not a member: treat as no organisation; requireTenant() then refuses with 403.
        orgId = undefined;
      } else {
        orgId = orgHeader;
      }
    } else if (memberships.length === 1) {
      orgId = memberships[0].orgId;
    }
    return { kind: 'user', userId: found.userId, sessionId: found.id, orgId, memberships };
  }

  private async resolveDevice(token: string): Promise<RequestPrincipal> {
    if (!token) return { kind: 'anonymous' };
    const tokenHash = hashSecret(this.secret, token);
    const found = await withoutTenant(this.handle.db, async (tx) => {
      const [row] = await tx.select().from(deviceSession).where(eq(deviceSession.tokenHash, tokenHash));
      if (row?.revokedAt) return 'removed' as const;
      if (!row || row.expiresAt.getTime() < Date.now()) return undefined;
      if (Date.now() - row.lastSeenAt.getTime() > 5 * 60 * 1000) {
        // A year from the last time it was used (ISS-079): a counter in use never runs out, one forgotten in a drawer does.
        await tx.update(deviceSession).set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + TTL.deviceSessionMs) }).where(eq(deviceSession.id, row.id));
      }
      return row;
    });
    if (found === 'removed') return { kind: 'anonymous', removed: true };
    if (!found) return { kind: 'anonymous' };
    const device = await withTenant(this.handle.db, { orgId: found.orgId, terminalId: found.terminalId }, async (tx) => {
      const [t] = await tx
        .select({ id: terminal.id, branchId: terminal.branchId, status: terminal.status })
        .from(terminal)
        .where(eq(terminal.id, found.terminalId));
      return t;
    });
    if (!device || device.status !== 'active') return { kind: 'anonymous' };
    return { kind: 'device', orgId: found.orgId, terminalId: device.id, branchId: device.branchId };
  }

  // ---- memberships ---------------------------------------------------------

  async membershipsOf(userId: string): Promise<MembershipSummary[]> {
    return withoutTenant(
      this.handle.db,
      async (tx) => {
        const rows = await tx
          .select({ orgId: membership.orgId, role: membership.role, branchScope: membership.branchScope })
          .from(membership)
          .where(and(eq(membership.userId, userId), eq(membership.status, 'active')));
        return rows.map((r) => ({ orgId: r.orgId, role: r.role, branchScope: r.branchScope ?? [] }));
      },
      { userId },
    );
  }

  private async membershipsWithNames(userId: string) {
    const memberships = await this.membershipsOf(userId);
    const named = [];
    for (const m of memberships) {
      const [org] = await withTenant(this.handle.db, { orgId: m.orgId, userId }, (tx: Tx) =>
        tx
          .select({ tradeName: organisation.tradeName, tradeNameTa: organisation.tradeNameTa, defaultLanguage: organisation.defaultLanguage })
          .from(organisation)
          .where(eq(organisation.id, m.orgId)),
      );
      named.push({ ...m, tradeName: org?.tradeName ?? '', tradeNameTa: org?.tradeNameTa ?? null, defaultLanguage: org?.defaultLanguage ?? 'ta' });
    }
    return named;
  }

  warnIfDevHeaders(enabled: boolean): void {
    if (enabled) this.logger.warn('TENANT_SOURCE=dev-headers: x-org-id / x-user-id headers are trusted. Never in production.');
  }
}
