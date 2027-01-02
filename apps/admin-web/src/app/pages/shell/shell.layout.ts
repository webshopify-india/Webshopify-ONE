import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { BranchStore } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { mainAnchor } from '../public/public-chrome';

type NoticeTone = 'info' | 'warn' | 'stop';

/**
 * The application frame under `/app`: the shop, the branch being worked in when
 * there is more than one (ADR-019), the person, the navigation and one line
 * about the account when there is something to say (demo days left, payment
 * due, read-only). The line comes from the same rule the API enforces
 * (ADR-012), so what it says and what the API allows cannot differ.
 */
@Component({
  selector: 'ws-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="shell">
      <a class="skip-link" [attr.href]="skipHref()" (click)="skipToMain($event)">{{ t('common.skip') }}</a>
      <header class="shell__top no-print">
        <a class="shell__wordmark" routerLink="/app">{{ t('app.name') }}</a>
        <div class="shell__org">
          @if (session.memberships().length > 1) {
            <label class="visually-hidden" for="org">{{ t('org.switch') }}</label>
            <select id="org" class="ws-select" (change)="selectOrg($event)">
              @for (m of session.memberships(); track m.orgId) {
                <option [value]="m.orgId" [selected]="m.orgId === session.selectedOrgId()">{{ session.nameOf(m) }}</option>
              }
            </select>
          } @else if (session.selected(); as m) {
            <span class="shell__orgname">{{ session.nameOf(m) }}</span>
          } @else {
            <span class="shell__orgname">{{ t('org.none') }}</span>
          }
          @if (branches.several()) {
            <label class="shell__branch-label" for="branch-choice">{{ t('branch.label') }}</label>
            <select id="branch-choice" class="ws-select shell__branch" data-testid="branch-choice" [attr.title]="t('branch.choose')" (change)="selectBranch($event)">
              @for (b of branches.open(); track b.id) {
                <option [value]="b.id" [selected]="b.id === branches.current()?.id">{{ branches.nameOf(b) }}</option>
              }
            </select>
          }
        </div>
        <div class="shell__actions">
          <button type="button" class="ws-btn ws-btn--ghost" (click)="i18n.toggle()" [attr.aria-label]="t('common.language')">{{ t('common.languageToggle') }}</button>
          <span class="shell__user">{{ session.user()?.name || session.user()?.phone }}</span>
          <button type="button" class="ws-btn ws-btn--secondary" (click)="signOut()">{{ t('common.signOut') }}</button>
        </div>
      </header>
      @if (notice(); as n) {
        <div class="shell__notice no-print" role="status" [class.shell__notice--warn]="n.tone === 'warn'" [class.shell__notice--stop]="n.tone === 'stop'">
          <span>{{ n.text }}</span>
          <a routerLink="/app/subscription">{{ t('account.seePlans') }}</a>
        </div>
      }
      <div class="shell__body">
        <nav class="shell__nav no-print" [attr.aria-label]="t('nav.dashboard')">
          <a routerLink="/app" routerLinkActive="is-active" [routerLinkActiveOptions]="{ exact: true }">{{ t('nav.dashboard') }}</a>
          @if (seesBooks()) {
            <a routerLink="/app/bills" routerLinkActive="is-active">{{ t('nav.bills') }}</a>
            <a routerLink="/app/customers" routerLinkActive="is-active">{{ t('nav.customers') }}</a>
          }
          @if (managesPeople()) {
            <a routerLink="/app/branches" routerLinkActive="is-active">{{ t('nav.branches') }}</a>
          }
          <a routerLink="/app/terminals" routerLinkActive="is-active">{{ t('nav.terminals') }}</a>
          @if (managesPeople()) {
            <a routerLink="/app/users" routerLinkActive="is-active">{{ t('nav.users') }}</a>
          }
          <a routerLink="/app/products" routerLinkActive="is-active">{{ t('nav.products') }}</a>
          @if (managesPeople()) {
            <a routerLink="/app/website" routerLinkActive="is-active">{{ t('nav.website') }}</a>
          }
          @if (takesOrders()) {
            <a routerLink="/app/orders" routerLinkActive="is-active">{{ t('nav.orders') }}</a>
          }
          @if (managesPeople()) {
            <a routerLink="/app/complaints" routerLinkActive="is-active">{{ t('nav.complaints') }}</a>
          }
          <a routerLink="/app/labels" routerLinkActive="is-active">{{ t('nav.labels') }}</a>
          <a routerLink="/app/stock" routerLinkActive="is-active">{{ t('nav.stock') }}</a>
          <a routerLink="/app/expiry" routerLinkActive="is-active">{{ t('nav.expiry') }}</a>
          <a routerLink="/app/counts" routerLinkActive="is-active">{{ t('nav.counts') }}</a>
          @if (branches.shopHasSeveral()) {
            <a routerLink="/app/transfers" routerLinkActive="is-active">{{ t('nav.transfers') }}</a>
          }
          @if (seesBooks()) {
            <a routerLink="/app/purchases" routerLinkActive="is-active">{{ t('nav.purchases') }}</a>
            <a routerLink="/app/suppliers" routerLinkActive="is-active">{{ t('nav.suppliers') }}</a>
            <a routerLink="/app/day-book" routerLinkActive="is-active">{{ t('dayBook.title') }}</a>
            <a routerLink="/app/profit" routerLinkActive="is-active">{{ t('profit.title') }}</a>
            <a routerLink="/app/reports" routerLinkActive="is-active">{{ t('nav.reports') }}</a>
          }
          <a routerLink="/app/subscription" routerLinkActive="is-active">{{ t('nav.subscription') }}</a>
        </nav>
        <main class="shell__main" id="main" tabindex="-1">
          <router-outlet />
        </main>
      </div>
    </div>
  `,
  styles: `
    .shell { min-height: 100vh; display: flex; flex-direction: column; }
    .shell__top { display: flex; align-items: center; gap: var(--space-4); flex-wrap: wrap; min-height: 56px; padding: var(--space-2) var(--space-4); background: var(--surface); border-bottom: 1px solid var(--border); }
    .shell__wordmark { font-weight: 700; color: var(--brand-600); text-decoration: none; }
    .shell__org { flex: 1 1 200px; min-width: 0; display: flex; align-items: center; gap: var(--space-2) var(--space-3); flex-wrap: wrap; }
    .shell__branch-label { font-size: 14px; line-height: 20px; color: var(--ink-muted); }
    .shell__branch { width: auto; max-width: 100%; }
    .shell__orgname { font-weight: 600; }
    .shell__actions { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
    .shell__user { font-size: 14px; line-height: 20px; color: var(--ink-muted); }
    .shell__notice { display: flex; align-items: center; gap: var(--space-2) var(--space-4); flex-wrap: wrap; padding: var(--space-2) var(--space-4); font-size: 14px; line-height: 20px; background: var(--brand-50); color: var(--ink); border-bottom: 1px solid var(--brand-100); }
    .shell__notice a { font-weight: 600; color: var(--brand-700); }
    .shell__notice--warn { background: var(--amber-50); border-bottom-color: var(--amber-600); }
    .shell__notice--stop { background: var(--red-50); border-bottom-color: var(--red-600); }
    .shell__body { flex: 1; display: flex; flex-wrap: wrap; }
    .shell__nav { flex: 0 0 var(--sidebar); display: flex; flex-direction: column; gap: 2px; padding: var(--space-4) var(--space-3); background: var(--surface); border-right: 1px solid var(--border); }
    .shell__nav a { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); min-height: 44px; padding: 0 var(--space-3); border-radius: var(--radius-md); color: var(--ink); text-decoration: none; font-weight: 500; }
    .shell__nav a:hover { background: var(--surface-3); }
    .shell__nav a.is-active { background: var(--brand-50); color: var(--brand-800); font-weight: 600; }
    .shell__main { flex: 999 1 560px; min-width: 0; padding: var(--space-6) var(--space-6) var(--space-12); }
    @media (max-width: 760px) {
      .shell__nav { flex: 1 1 100%; flex-direction: row; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--border); padding: var(--space-2) var(--space-3); }
      .shell__nav a { flex: 0 0 auto; white-space: nowrap; }
      .shell__main { flex: 1 1 100%; max-width: 100%; padding: var(--space-4); }
    }
  `,
})
export class ShellLayout {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  protected readonly branches = inject(BranchStore);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  /** Owners, managers and accountants see the bills, purchases and suppliers; the API enforces the same rule. */
  protected readonly seesBooks = computed(() => ['owner', 'manager', 'accountant'].includes(this.session.selected()?.role ?? ''));
  protected readonly takesOrders = computed(() => ['owner', 'manager', 'cashier'].includes(this.session.selected()?.role ?? ''));
  /** Owners and managers see People and Branches; the API enforces the same rule. */
  protected readonly managesPeople = computed(() => ['owner', 'manager'].includes(this.session.selected()?.role ?? ''));

  /** One line about the account, or nothing when a paid plan is simply running. */
  protected readonly notice = computed<{ tone: NoticeTone; text: string } | null>(() => {
    const account = this.session.account();
    if (!account) return null;
    const { state, reason, daysLeft } = account.access;
    if (state === 'read_only') {
      const key = reason === 'DEMO_ENDED' ? 'account.demoEnded' : reason === 'SUBSCRIPTION_LAPSED' ? 'account.lapsed' : 'account.readOnlyAction';
      return { tone: 'stop', text: this.t(key) };
    }
    if (state === 'grace') return { tone: 'warn', text: this.t(daysLeft === 1 ? 'account.graceOne' : 'account.grace', { days: daysLeft }) };
    if (account.subscription?.kind === 'demo') return { tone: 'info', text: this.t(daysLeft === 1 ? 'account.demoLeftOne' : 'account.demoLeftMany', { days: daysLeft }) };
    return null;
  });

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  protected skipHref(): string {
    return mainAnchor(this.router.url);
  }
  protected skipToMain(event: Event): void {
    event.preventDefault();
    this.document.getElementById('main')?.focus();
  }

  /** Work in another branch: every screen about stock, counts, purchases and counters follows. */
  protected selectBranch(event: Event): void {
    this.branches.select((event.target as HTMLSelectElement).value);
  }

  protected selectOrg(event: Event): void {
    this.session.select((event.target as HTMLSelectElement).value);
    this.router.navigateByUrl('/app');
  }

  protected async signOut(): Promise<void> {
    if (await this.session.signOut()) await this.router.navigateByUrl('/sign-in');
  }
}
