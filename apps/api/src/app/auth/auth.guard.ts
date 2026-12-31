import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { bindLogContext } from '../observability/fastify-setup';
import { principalFromDevHeaders, setPrincipal } from '../tenant/tenant-context';
import { AuthService } from './auth.service';
import { IS_PUBLIC } from './public.decorator';

/**
 * The session cookie's name. In production the `__Host-` prefix makes browsers
 * refuse any copy that carries a Domain attribute or lacks Secure, so no other
 * site under the parent domain can plant or read it (ADR-011).
 */
export function sessionCookieName(production: boolean): string {
  return production ? '__Host-wso_session' : 'wso_session';
}

/**
 * Global guard: resolves the principal for every request (session token,
 * cookie or device token), stores it in the request context, and rejects
 * anonymous callers on routes that are not marked @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly devHeaders: boolean;
  private readonly cookieName: string;

  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.devHeaders = config.get('TENANT_SOURCE') === 'dev-headers' && config.get('NODE_ENV') !== 'production';
    this.cookieName = sessionCookieName(config.get('NODE_ENV') === 'production');
    this.auth.warnIfDevHeaders(this.devHeaders);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest & { cookies?: Record<string, string> }>();
    const headers = request.headers as Record<string, string | undefined>;

    let principal = await this.auth.resolve({
      authorization: headers['authorization'],
      cookieToken: request.cookies?.[this.cookieName],
      orgHeader: headers['x-org-id'],
    });
    if (principal.kind === 'anonymous' && this.devHeaders) {
      principal = principalFromDevHeaders(headers as Record<string, unknown>) ?? principal;
    }
    setPrincipal(principal);
    // From here every log line of this request names the tenant and the actor.
    bindLogContext(request, { principal: principal.kind, orgId: principal.orgId, userId: principal.userId, terminalId: principal.terminalId });

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    if (principal.removed) throw new UnauthorizedException({ message: 'This counter was removed', code: 'COUNTER_REMOVED' });
    if (principal.kind === 'anonymous') throw new UnauthorizedException('Sign in required');
    return true;
  }
}
