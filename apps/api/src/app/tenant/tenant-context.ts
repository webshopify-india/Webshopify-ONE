import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { TenantContext } from '@webshopify-one/core';
import { AsyncLocalStorage } from 'node:async_hooks';

export type PrincipalKind = 'anonymous' | 'user' | 'device' | 'dev';

export interface MembershipSummary {
  orgId: string;
  role: string;
  branchScope: string[];
}

/** Who is calling, resolved once per request by the AuthGuard. */
export interface RequestPrincipal {
  kind: PrincipalKind;
  /** The credentials were those of a counter that was removed: it is told so, and not merely that nobody knows it. */
  removed?: boolean;
  userId?: string;
  sessionId?: string;
  terminalId?: string;
  branchId?: string;
  /** The organisation selected for this request, when the caller may act in one. */
  orgId?: string;
  memberships?: MembershipSummary[];
}

export const ANONYMOUS: RequestPrincipal = { kind: 'anonymous' };

/**
 * Request-scoped principal. The Fastify onRequest hook opens a fresh mutable
 * store per request; the guard fills it IN PLACE. (Replacing the store with
 * `enterWith` inside an async guard would not reach the route handler, which
 * continues in the context captured before the guard awaited.)
 */
export const principalStorage = new AsyncLocalStorage<RequestPrincipal>();

export function openRequestContext(): RequestPrincipal {
  const store: RequestPrincipal = { ...ANONYMOUS };
  principalStorage.enterWith(store);
  return store;
}

export function setPrincipal(principal: RequestPrincipal): void {
  const store = principalStorage.getStore();
  if (!store) {
    principalStorage.enterWith({ ...principal });
    return;
  }
  for (const key of Object.keys(store) as Array<keyof RequestPrincipal>) delete store[key];
  Object.assign(store, principal);
}

export function getPrincipal(): RequestPrincipal {
  return principalStorage.getStore() ?? ANONYMOUS;
}

/** A signed-in person (not a device). */
export function requireUser(): RequestPrincipal & { userId: string } {
  const principal = getPrincipal();
  if ((principal.kind !== 'user' && principal.kind !== 'dev') || !principal.userId) {
    throw new UnauthorizedException('Sign in required');
  }
  return principal as RequestPrincipal & { userId: string };
}

/** A caller acting inside one organisation: a member with an organisation selected, or a registered device. */
export function requireTenant(): TenantContext {
  const principal = getPrincipal();
  if (principal.kind === 'anonymous') {
    throw new UnauthorizedException('Sign in required');
  }
  if (!principal.orgId) {
    throw new ForbiddenException('No organisation selected: send x-org-id for one of your organisations');
  }
  return { orgId: principal.orgId, userId: principal.userId, terminalId: principal.terminalId };
}

export interface DeviceContext {
  orgId: string;
  terminalId: string;
  branchId: string;
}

/** A registered counter device acting for its organisation and branch; people and anonymous callers are refused. */
export function requireDevice(): DeviceContext {
  const principal = getPrincipal();
  if (principal.kind === 'anonymous') {
    throw new UnauthorizedException('Device token required');
  }
  if (principal.kind !== 'device' || !principal.orgId || !principal.terminalId || !principal.branchId) {
    throw new ForbiddenException('This action is for registered counter devices');
  }
  return { orgId: principal.orgId, terminalId: principal.terminalId, branchId: principal.branchId };
}

/** Development only (TENANT_SOURCE=dev-headers outside production): principal from headers, no checks. */
export function principalFromDevHeaders(headers: Record<string, unknown>): RequestPrincipal | undefined {
  const pick = (name: string): string | undefined => {
    const value = headers[name];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  };
  const orgId = pick('x-org-id');
  const userId = pick('x-user-id');
  const terminalId = pick('x-terminal-id');
  if (!orgId && !userId && !terminalId) return undefined;
  return { kind: 'dev', orgId, userId, terminalId };
}
