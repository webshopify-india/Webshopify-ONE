import { type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { bindLogContext } from '../observability/fastify-setup';
import { principalFromDevHeaders, setPrincipal } from '../tenant/tenant-context';
import { AuthService } from './auth.service';
import { IS_PUBLIC } from './public.decorator';

export const SESSION_COOKIE = 'wso_session';

/**
 * Global guard: resolves the principal for every request (session token,
 * cookie or device token), stores it in the request context, and rejects
 * anonymous callers on routes that are not marked @Public().
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly devHeaders: boolean;

  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
    config: ConfigService,
  ) {
    this.devHeaders = config.get('TENANT_SOURCE') === 'dev-headers' && config.get('NODE_ENV') !== 'production';
    this.auth.warnIfDevHeaders(this.devHeaders);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest & { cookies?: Record<string, string> }>();
    const headers = request.headers as Record<string, string | undefined>;

    let principal = await this.auth.resolve({
      authorization: headers['authorization'],
      cookieToken: request.cookies?.[SESSION_COOKIE],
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
    if (principal.kind === 'anonymous') throw new UnauthorizedException('Sign in required');
    return true;
  }
}
