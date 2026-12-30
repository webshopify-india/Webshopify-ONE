import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, type Observable, switchMap } from 'rxjs';
import { getPrincipal } from '../tenant/tenant-context';
import { ALLOW_WHEN_READ_ONLY } from './allow-read-only.decorator';
import { SubscriptionsService } from './subscriptions.service';

const CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The read-only gate (ADR-012). A request that changes an organisation's data
 * is refused when the organisation's demo has ended or its plan has lapsed.
 * Reading, signing in and the routes marked @AllowWhenReadOnly() keep working.
 * Runs after the guards, so the caller is already known.
 */
@Injectable()
export class WriteAccessInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ method: string }>();
    if (!CHANGING.has(request.method)) return next.handle();
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_WHEN_READ_ONLY, [context.getHandler(), context.getClass()])) return next.handle();
    const principal = getPrincipal();
    if (principal.kind === 'anonymous' || !principal.orgId) return next.handle();
    const ctx = { orgId: principal.orgId, userId: principal.userId, terminalId: principal.terminalId };
    return from(this.subscriptions.requireWrite(ctx)).pipe(switchMap(() => next.handle()));
  }
}
