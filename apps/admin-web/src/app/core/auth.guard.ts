import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { afterEntryUrl } from './intent';
import { SessionStore } from './session.store';

/** Signed-in people only; without an organisation they go to setup. */
export const authGuard: CanActivateFn = async (route) => {
  const session = inject(SessionStore);
  const router = inject(Router);
  if (!session.loaded()) await session.load();
  if (!session.user()) return router.createUrlTree(['/sign-in']);
  const wantsSetup = route.routeConfig?.path === 'setup';
  if (session.memberships().length === 0 && !wantsSetup) return router.createUrlTree(['/setup']);
  return true;
};

/** Pages for some roles only (the API enforces the same rule); others go to the dashboard. */
export const roleGuard =
  (roles: string[]): CanActivateFn =>
  async () => {
    const session = inject(SessionStore);
    const router = inject(Router);
    if (!session.loaded()) await session.load();
    if (!session.user()) return router.createUrlTree(['/sign-in']);
    return roles.includes(session.selected()?.role ?? '') ? true : router.createUrlTree(['/app']);
  };

/** Sign-in page: people who are already signed in go on to their shop, or to setup if they have none yet. */
export const guestGuard: CanActivateFn = async () => {
  const session = inject(SessionStore);
  const router = inject(Router);
  if (!session.loaded()) await session.load();
  if (!session.user()) return true;
  return router.parseUrl(session.memberships().length ? afterEntryUrl() : '/setup');
};
