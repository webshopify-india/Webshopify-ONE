import { CanActivateFn, Route } from '@angular/router';
import { authGuard, guestGuard, roleGuard } from './core/auth.guard';

/** Fetches the first page's code while the server is still asked who this is: on a phone each wait is felt (AC-ANA-001). */
const ahead: CanActivateFn = (_route, state) => {
  import('./pages/shell/shell.layout').catch(() => undefined);
  if (state.url.split(/[?#]/)[0] === '/app') import('./pages/dashboard/dashboard.page').catch(() => undefined);
  return true;
};

/**
 * One origin (ADR-011): the introduction and plans are public and have one
 * address per language; `/start` and `/sign-in` lead in; the application lives
 * under `/app`; any other address is the not-found page, answered with HTTP
 * 404 by the server. A route's `title` is a dictionary key (see
 * AppTitleStrategy); public pages write their own head tags instead.
 */
export const appRoutes: Route[] = [
  { path: '', pathMatch: 'full', data: { lang: 'en' }, loadComponent: () => import('./pages/public/landing.page').then((m) => m.LandingPage) },
  { path: 'ta', pathMatch: 'full', data: { lang: 'ta' }, loadComponent: () => import('./pages/public/landing.page').then((m) => m.LandingPage) },
  { path: 'pricing', data: { lang: 'en' }, loadComponent: () => import('./pages/public/pricing.page').then((m) => m.PricingPage) },
  { path: 'ta/pricing', data: { lang: 'ta' }, loadComponent: () => import('./pages/public/pricing.page').then((m) => m.PricingPage) },
  { path: 'start', loadComponent: () => import('./pages/start/start.page').then((m) => m.StartPage) },
  { path: 'b', title: 'shared.title', loadComponent: () => import('./pages/shared/shared-bill.page').then((m) => m.SharedBillPage) },
  {
    path: 'sign-in',
    title: 'signIn.title',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/sign-in/sign-in.page').then((m) => m.SignInPage),
  },
  {
    path: 'setup',
    title: 'setup.title',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/setup/setup.page').then((m) => m.SetupPage),
  },
  {
    path: 'app',
    canActivate: [ahead, authGuard],
    loadComponent: () => import('./pages/shell/shell.layout').then((m) => m.ShellLayout),
    children: [
      { path: '', pathMatch: 'full', title: 'nav.dashboard', loadComponent: () => import('./pages/dashboard/dashboard.page').then((m) => m.DashboardPage) },
      { path: 'branches', title: 'nav.branches', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/branches/branches.page').then((m) => m.BranchesPage) },
      { path: 'terminals', title: 'nav.terminals', loadComponent: () => import('./pages/terminals/terminals.page').then((m) => m.TerminalsPage) },
      { path: 'users', title: 'nav.users', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/users/users.page').then((m) => m.UsersPage) },
      { path: 'products', title: 'nav.products', loadComponent: () => import('./pages/products/products.page').then((m) => m.ProductsPage) },
      { path: 'products/import', title: 'products.import', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/products/import.page').then((m) => m.ImportPage) },
      { path: 'website', title: 'nav.website', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/website/website.page').then((m) => m.WebsitePage) },
      { path: 'orders', title: 'nav.orders', canActivate: [roleGuard(['owner', 'manager', 'cashier'])], loadComponent: () => import('./pages/orders/orders.page').then((m) => m.OrdersPage) },
      { path: 'complaints', title: 'nav.complaints', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/orders/complaints.page').then((m) => m.ComplaintsPage) },
      { path: 'labels', title: 'nav.labels', loadComponent: () => import('./pages/labels/labels.page').then((m) => m.LabelsPage) },
      { path: 'labels/pack', title: 'pack.title', loadComponent: () => import('./pages/labels/pack-labels.page').then((m) => m.PackLabelsPage) },
      { path: 'stock', title: 'nav.stock', loadComponent: () => import('./pages/stock/stock.page').then((m) => m.StockPage) },
      { path: 'expiry', title: 'nav.expiry', loadComponent: () => import('./pages/stock/expiry.page').then((m) => m.ExpiryPage) },
      { path: 'counts', title: 'nav.counts', loadComponent: () => import('./pages/counts/counts.page').then((m) => m.CountsPage) },
      { path: 'counts/:id', title: 'nav.counts', loadComponent: () => import('./pages/counts/count.page').then((m) => m.CountPage) },
      { path: 'transfers', title: 'nav.transfers', loadComponent: () => import('./pages/transfers/transfers.page').then((m) => m.TransfersPage) },
      { path: 'transfers/new', title: 'transfers.send', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/transfers/transfer-new.page').then((m) => m.TransferNewPage) },
      { path: 'transfers/:id', title: 'nav.transfers', loadComponent: () => import('./pages/transfers/transfer.page').then((m) => m.TransferPage) },
      { path: 'bills', title: 'nav.bills', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/bills/bills.page').then((m) => m.BillsPage) },
      { path: 'bills/:id', title: 'nav.bills', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/bills/bill.page').then((m) => m.BillPage) },
      { path: 'day-book', title: 'dayBook.title', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/reports/day-book.page').then((m) => m.DayBookPage) },
      { path: 'profit', title: 'profit.title', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/reports/profit.page').then((m) => m.ProfitPage) },
      { path: 'reports', title: 'nav.reports', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/reports/gst.page').then((m) => m.GstPage) },
      { path: 'bills/:id/sheet', title: 'sheet.title', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/bills/sheet.page').then((m) => m.SheetPage) },
      { path: 'purchases', title: 'nav.purchases', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/purchases/purchases.page').then((m) => m.PurchasesPage) },
      { path: 'purchases/new', title: 'purchases.new', canActivate: [roleGuard(['owner', 'manager'])], loadComponent: () => import('./pages/purchases/purchase-new.page').then((m) => m.PurchaseNewPage) },
      { path: 'purchases/:id', title: 'nav.purchases', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/purchases/purchase-detail.page').then((m) => m.PurchaseDetailPage) },
      { path: 'suppliers', title: 'nav.suppliers', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/purchases/suppliers.page').then((m) => m.SuppliersPage) },
      { path: 'customers', title: 'nav.customers', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/customers/customers.page').then((m) => m.CustomersPage) },
      { path: 'customers/:id', title: 'nav.customers', canActivate: [roleGuard(['owner', 'manager', 'accountant'])], loadComponent: () => import('./pages/customers/customer.page').then((m) => m.CustomerPage) },
      { path: 'subscription', title: 'nav.subscription', loadComponent: () => import('./pages/subscription/subscription.page').then((m) => m.SubscriptionPage) },
    ],
  },
  { path: '**', loadComponent: () => import('./pages/not-found/not-found.page').then((m) => m.NotFoundPage) },
];
