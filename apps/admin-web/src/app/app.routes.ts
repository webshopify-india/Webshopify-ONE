import { Route } from '@angular/router';
import { authGuard, guestGuard, roleGuard } from './core/auth.guard';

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
      { path: 'users', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/users/users.page').then((m) => m.UsersPage) },
      { path: 'products', loadComponent: () => import('./pages/products/products.page').then((m) => m.ProductsPage) },
      { path: 'products/import', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/products/import.page').then((m) => m.ImportPage) },
      { path: 'stock', loadComponent: () => import('./pages/stock/stock.page').then((m) => m.StockPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
