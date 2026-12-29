import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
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

/** Sign-in page: already signed in people go home. */
export const guestGuard: CanActivateFn = async () => {
  const session = inject(SessionStore);
  const router = inject(Router);
  if (!session.loaded()) await session.load();
  return session.user() ? router.createUrlTree(['/']) : true;
};
