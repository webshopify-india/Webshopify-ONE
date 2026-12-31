import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CustomerList, SalesDay, ShiftRow, ShiftsDay, TurnoverView } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });

@Component({
  selector: 'ws-dashboard-page',
  imports: [RouterLink, BranchLineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('dashboard.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('dashboard.welcome', { name: session.user()?.name || '' }) }}</p>
        <ws-branch-line />
      </header>

      @if (turnover(); as v) {
        <div class="ws-banner ws-banner--warn" role="status" data-testid="turnover-due">{{ t(v.band ? 'turnover.dueAgain' : 'turnover.due', { year: v.lastYear }) }} · <a routerLink="/app/terminals" fragment="turnover">{{ t('turnover.go') }}</a></div>
      }

      <section class="ws-grid" aria-label="{{ t('dashboard.title') }}">
        <article class="ws-card stat">
          <span class="stat__label">{{ t('dashboard.todaySales') }}</span>
          @if (today(); as d) {
            <span class="stat__value num" data-testid="today">{{ inr(d.takings) }}</span>
            <span class="stat__note">{{ t(d.bills === 1 ? 'bills.countOne' : 'bills.count', { count: d.bills }) }} · <a routerLink="/app/bills">{{ t('nav.bills') }}</a>@if (d.returned) { <br />{{ t('credits.returned', { amount: inr(d.returned), left: inr(d.takings - d.returned) }) }} }</span>
          } @else {
            <span class="stat__value num">—</span>
            <span class="stat__note">{{ t('dashboard.afterBilling') }}</span>
          }
        </article>
        <article class="ws-card stat">
          <span class="stat__label">{{ t('dashboard.kadanDue') }}</span>
          @if (owing(); as o) {
            <span class="stat__value num" data-testid="kadan">{{ inr(o.amount) }}</span>
            <span class="stat__note">{{ t(o.customers === 1 ? 'customers.countOne' : 'customers.count', { count: o.customers }) }} · <a routerLink="/app/customers">{{ t('nav.customers') }}</a></span>
          } @else {
            <span class="stat__value num">—</span>
          }
        </article>
        <article class="ws-card stat">
          <span class="stat__label">{{ t('dashboard.lowStock') }}</span>
          <span class="stat__value num">{{ lowStock() === null ? '—' : lowStock() }}</span>
          <span class="stat__note">
            @if (lowStock() !== null) {
              {{ t('dashboard.lowStockCount', { count: lowStock() ?? 0 }) }}
              @if (negative()) { · {{ t('dashboard.negativeCount', { count: negative() }) }} }
              · <a routerLink="/app/stock">{{ t('dashboard.viewStock') }}</a>
            } @else {
              {{ t('common.loading') }}
            }
          </span>
        </article>
        <article class="ws-card stat">
          <span class="stat__label">{{ t('dashboard.onlineOrders') }}</span>
          <span class="stat__value num">—</span>
          <span class="stat__note">{{ t('dashboard.afterBilling') }}</span>
        </article>
      </section>

      @for (s of today()?.shifts ?? []; track s.id) {
        <div class="ws-banner" role="status" data-testid="shift" [class.ws-banner--error]="s.counted < s.expected" [class.ws-banner--warn]="s.counted > s.expected" [class.ws-banner--success]="s.counted === s.expected">
          {{ t('dashboard.shift', { counter: s.counter, time: time(s.closedAt) }) }}: {{ s.counted === s.expected ? t('shifts.right') : t(s.counted < s.expected ? 'shifts.short' : 'shifts.over', { amount: inr(diff(s)) }) }}@if (s.reason) { ({{ s.reason }}) } ·
          <a routerLink="/app/bills">{{ t('dashboard.viewShift') }}</a>
        </div>
      }

      @if (incoming() > 0) {
        <div class="ws-banner ws-banner--info" role="status" data-testid="incoming">
          {{ incoming() === 1 ? t('dashboard.incoming.one') : t('dashboard.incoming', { count: incoming() }) }} ·
          <a routerLink="/app/transfers">{{ t('dashboard.viewTransfers') }}</a>
        </div>
      }

      @if (expiry(); as e) {
        @if (e.expired > 0 || e.expiring > 0) {
          <div class="ws-banner" role="status" [class.ws-banner--error]="e.expired > 0" [class.ws-banner--warn]="e.expired === 0">
            @if (e.expired > 0) { {{ t('dashboard.expired', { count: e.expired }) }} · }
            @if (e.expiring > 0) { {{ e.days === 1 ? t('dashboard.expiring.one', { count: e.expiring }) : t('dashboard.expiring', { days: e.days, count: e.expiring }) }} · }
            <a routerLink="/app/expiry">{{ t('dashboard.viewExpiry') }}</a>
          </div>
        }
      }

      <section class="ws-card ws-stack">
        <h2 class="steps__title">{{ t('dashboard.nextSteps') }}</h2>
        <ol class="steps">
          <li class="steps__item">
            <div>
              <strong>{{ t('dashboard.step.terminal') }}</strong>
              <p class="ws-help">{{ t('dashboard.step.terminalHelp') }}</p>
            </div>
            <a class="ws-btn ws-btn--primary" routerLink="/app/terminals">{{ t('dashboard.go') }}</a>
          </li>
          <li class="steps__item">
            <div>
              <strong>{{ t('dashboard.step.products') }}</strong>
              <p class="ws-help">{{ t('dashboard.step.productsHelp') }}</p>
            </div>
            <a class="ws-btn ws-btn--primary" routerLink="/app/products/import">{{ t('dashboard.go') }}</a>
          </li>
          <li class="steps__item steps__item--soon">
            <strong>{{ t('dashboard.step.site') }}</strong>
            <span class="ws-pill ws-pill--muted">{{ t('dashboard.step.soon') }}</span>
          </li>
        </ol>
      </section>
    </div>
  `,
  styles: `
    .stat { display: flex; flex-direction: column; gap: var(--space-1); }
    .stat__label { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--ink-muted); }
    .stat__value { font-size: 32px; line-height: 40px; font-weight: 600; }
    .stat__note { font-size: 13px; line-height: 18px; color: var(--ink-subtle); }
    .steps__title { font-size: 18px; line-height: 26px; font-weight: 600; }
    .steps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
    .steps__item { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); padding: var(--space-3) 0; border-top: 1px solid var(--border); }
    .steps__item:first-child { border-top: 0; }
    .steps__item--soon { color: var(--ink-muted); }
  `,
})
export class DashboardPage {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);
  /** Items at or below their reorder level; null until loaded. */
  protected readonly lowStock = signal<number | null>(null);
  protected readonly negative = signal(0);
  /** Batches past their date, and near it within the shop's number of days; null until loaded or when it cannot be read. */
  protected readonly expiry = signal<{ expired: number; expiring: number; days: number } | null>(null);
  /** Transfers sent to this branch that nobody has received yet. */
  protected readonly incoming = signal(0);
  /** Today's bills and closed shifts, for those who may see a day's takings; null for others, and until there is one. */
  protected readonly today = signal<{ takings: number; bills: number; returned: number; shifts: ShiftRow[] } | null>(null);
  /** What all customers together owe; null for those who may not see it. */
  protected readonly owing = signal<CustomerList['owing'] | null>(null);
  /** The owner has still to say how big the turnover was. */
  protected readonly turnover = signal<TurnoverView | null>(null);
  protected inr = (amount: number) => formatInr(amount);
  protected diff = (s: ShiftRow) => Math.abs(s.counted - s.expected);
  protected time = (iso: string) => clock.format(new Date(iso));
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  constructor() {
    if (this.session.selected()?.role === 'owner') void this.api.get<TurnoverView>('/organisations/turnover').then((v) => this.turnover.set(v.due ? v : null), () => undefined);
    // The figures are the working branch's, like the lists they lead to.
    whenBranchChanges((branch) => {
      void this.load(branch ? `?branchId=${branch.id}` : '');
      void this.loadIncoming(branch?.id ?? null);
      void this.loadToday(branch ? `?branchId=${branch.id}` : '');
    });
  }

  private async loadToday(of: string): Promise<void> {
    this.today.set(null);
    this.owing.set(null);
    if (!['owner', 'manager', 'accountant'].includes(this.session.selected()?.role ?? '')) return;
    void this.api.get<CustomerList>('/customers').then(({ owing }) => this.owing.set(owing), () => undefined);
    try {
      const [{ totals }, { shifts }] = await Promise.all([this.api.get<SalesDay>(`/sales/bills${of}`), this.api.get<ShiftsDay>(`/sales/shifts${of}`)]);
      if (totals && (totals.bills > 0 || totals.returned.notes > 0 || shifts.length > 0)) this.today.set({ takings: totals.grandTotal, bills: totals.bills, returned: totals.returned.amount, shifts });
    } catch {
      this.today.set(null);
    }
  }

  private async loadIncoming(branchId: string | null): Promise<void> {
    this.incoming.set(0);
    if (!branchId) return;
    try {
      const onTheWay = await this.api.get<Array<{ direction: 'in' | 'out' | null }>>(`/inventory/transfers?branchId=${branchId}&status=in_transit`);
      this.incoming.set(onTheWay.filter((t) => t.direction === 'in').length);
    } catch {
      this.incoming.set(0);
    }
  }

  private async load(of: string): Promise<void> {
    try {
      const [low, exceptions] = await Promise.all([this.api.get<unknown[]>(`/inventory/low-stock${of}`), this.api.get<unknown[]>(`/inventory/exceptions${of}`)]);
      this.lowStock.set(low.length);
      this.negative.set(exceptions.length);
    } catch {
      this.lowStock.set(0);
    }
    try {
      const list = await this.api.get<{ alertDays: number; expired: { batches: number }; expiring: { batches: number } }>(`/inventory/expiry${of}`);
      this.expiry.set({ expired: list.expired.batches, expiring: list.expiring.batches, days: list.alertDays });
    } catch {
      this.expiry.set(null);
    }
  }
}
