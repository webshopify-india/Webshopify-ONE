import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { OrgContext } from './org-context';

/** Adds the selected organisation to every API call; the API checks it against the caller's memberships. */
export const orgInterceptor: HttpInterceptorFn = (request, next) => {
  const orgId = inject(OrgContext).selectedOrgId();
  if (orgId && request.url.startsWith('/api/')) {
    return next(request.clone({ setHeaders: { 'x-org-id': orgId } }));
  }
  return next(request);
};
