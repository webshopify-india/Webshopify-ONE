import { UnauthorizedException } from '@nestjs/common';
import type { TenantContext } from '@webshopify-one/core';
import { AsyncLocalStorage } from 'node:async_hooks';

/** What a request may carry before authentication resolves it fully. */
export type RequestTenant = Partial<TenantContext>;

/** Request-scoped tenant context, set once per request in main.ts. */
export const tenantStorage = new AsyncLocalStorage<RequestTenant>();

export function getTenant(): RequestTenant {
  return tenantStorage.getStore() ?? {};
}

/** The tenant context for handlers that must run inside an organisation. */
export function requireTenant(): TenantContext {
  const tenant = getTenant();
  if (!tenant.orgId) {
    throw new UnauthorizedException('No organisation context');
  }
  return { orgId: tenant.orgId, userId: tenant.userId, terminalId: tenant.terminalId };
}

/** Development only: tenant from headers (replaced by authentication in M05). */
export function tenantFromHeaders(headers: Record<string, unknown>): RequestTenant {
  const pick = (name: string): string | undefined => {
    const value = headers[name];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  };
  return { orgId: pick('x-org-id'), userId: pick('x-user-id'), terminalId: pick('x-terminal-id') };
}
