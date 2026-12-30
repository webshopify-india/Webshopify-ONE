import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { from, mergeMap, type Observable } from 'rxjs';
import { getPrincipal } from '../tenant/tenant-context';
import { PermissionsService } from './permissions.service';

/** What an item cost, and what is worked out from it: stock past its date, a transfer, a count's differences, at cost. */
const COST_KEYS: ReadonlySet<string> = new Set(['costPrice', 'value', 'valueMore', 'valueLess', 'unvalued']);

/** The answer with every cost in it set to null, and whether there was one. Dates and other objects with a form of their own stay as they are. */
export function withoutCosts(answer: unknown): { answer: unknown; found: boolean } {
  let found = false;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node !== 'object' || node === null || (Object.getPrototypeOf(node) !== Object.prototype && Object.getPrototypeOf(node) !== null)) return node;
    return Object.fromEntries(
      Object.entries(node).map(([key, part]) => {
        if (!COST_KEYS.has(key)) return [key, walk(part)];
        if (part !== null && part !== undefined) found = true;
        return [key, null];
      }),
    );
  };
  return { answer: walk(answer), found };
}

/**
 * Cost prices leave the API only for those who may see them (`catalogue.cost.view`: owner, manager, accountant). Set over
 * a whole controller, so that a new route of it is covered from its first day; a counter device and anyone without a
 * role get none. Null here also stands for "no cost is known"; the screens go by the role to tell the two apart.
 */
@Injectable()
export class CostInterceptor implements NestInterceptor {
  constructor(private readonly permissions: PermissionsService) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    // Read now: the answer may arrive outside the request's own context.
    const { orgId, userId } = getPrincipal();
    return next.handle().pipe(
      mergeMap((answer) => {
        const bare = withoutCosts(answer);
        if (!bare.found) return [answer];
        return from(orgId && userId ? this.permissions.has({ orgId, userId }, 'catalogue.cost.view') : Promise.resolve(false)).pipe(mergeMap((sees) => [sees ? answer : bare.answer]));
      }),
    );
  }
}
