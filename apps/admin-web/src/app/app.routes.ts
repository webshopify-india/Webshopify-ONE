import { Route } from '@angular/router';
import { authGuard, guestGuard } from './core/auth.guard';

export const appRoutes: Route[] = [
  {
    path: 'sign-in',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/sign-in/sign-in.page').then((m) => m.SignInPage),
  },
  {
    path: 'setup',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/setup/setup.page').then((m) => m.SetupPage),
  },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell/shell.layout').then((m) => m.ShellLayout),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./pages/dashboard/dashboard.page').then((m) => m.DashboardPage) },
      { path: 'terminals', loadComponent: () => import('./pages/terminals/terminals.page').then((m) => m.TerminalsPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
