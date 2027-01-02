import { afterNextRender, ChangeDetectionStrategy, Component, DestroyRef, DOCUMENT, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Dashboard, ShiftRow, ShiftsDay, TurnoverView } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { ApiService } from '../../core/api.service';
import { BranchLineComponent } from '../../core/branch-line.component';
import { whenBranchChanges } from '../../core/branch.store';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { TodayComponent } from './today.component';

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const dayAndClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
/** A counter hands its bills over every half a minute; the page follows while somebody looks at it. */
const AGAIN_MS = 60_000;

@Component({
  selector: 'ws-dashboard-page',
  imports: [RouterLink, BranchLineComponent, TodayComponent],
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
        @if (figures()?.sales; as d) {
          <article class="ws-card stat">
            <span class="stat__label">{{ t('dashboard.todaySales') }}</span>
            <span class="stat__value num" data-testid="today">{{ inr(d.amount) }}</span>
            <span class="stat__note">{{ t(d.bills === 1 ? 'bills.countOne' : 'bills.count', { count: d.bills }) }} · <a routerLink="/app/bills">{{ t('nav.bills') }}</a>@if (d.returned.notes) { <br />{{ t('credits.returned', { amount: inr(d.returned.amount), left: inr(d.amount - d.returned.amount) }) }} }
              @if (d.weekAgo !== null) { <br /><span data-testid="week-ago">{{ t('dashboard.weekAgo', { amount: inr(d.weekAgo) }) }}</span> }</span>
          </article>
        }
        @if (figures()?.kadan; as o) {
          <article class="ws-card stat">
            <span class="stat__label">{{ t('dashboard.kadanDue') }}</span>
            <span class="stat__value num" data-testid="kadan">{{ inr(o.amount) }}</span>
            <span class="stat__note">{{ t(o.customers === 1 ? 'customers.countOne' : 'customers.count', { count: o.customers }) }} · <a routerLink="/app/customers">{{ t('nav.customers') }}</a></span>
          </article>
        }
        @if (figures()?.stock; as s) {
          <article class="ws-card stat">
            <span class="stat__label">{{ t('dashboard.lowStock') }}</span>
            <span class="stat__value num">{{ s.low }}</span>
            <span class="stat__note">{{ t('dashboard.lowStockCount', { count: s.low }) }}@if (s.negative) { · {{ t('dashboard.negativeCount', { count: s.negative }) }} } · <a routerLink="/app/stock">{{ t('dashboard.viewStock') }}</a></span>
          </article>
        }
        @if (figures()?.orders; as o) {
          <article class="ws-card stat">
            <span class="stat__label">{{ t('dashboard.onlineOrders') }}</span>
            <span class="stat__value num" data-testid="orders-waiting">{{ o.waiting }}</span>
            <span class="stat__note">{{ t('dashboard.ordersTaken', { count: o.taken }) }} · <a routerLink="/app/orders">{{ t('nav.orders') }}</a></span>
          </article>
        }
        @if (figures()?.complaints; as n) {
          <article class="ws-card stat">
            <span class="stat__label">{{ t('nav.complaints') }}</span>
            <span class="stat__value num" data-testid="complaints-open">{{ n }}</span>
            <span class="stat__note">{{ t('dashboard.complaints') }} · <a routerLink="/app/complaints">{{ t('nav.complaints') }}</a></span>
          </article>
        }
      </section>

      <p class="ws-help" role="status" data-testid="as-of">@if (figures(); as f) { {{ t(stale() ? 'dashboard.stale' : 'dashboard.asOf', { time: time(f.at) }) }} } @else { {{ t(stale() ? 'dashboard.failed' : 'common.loading') }} }</p>
      @for (c of figures()?.sales?.silent ?? []; track c.code) {
        <div class="ws-banner ws-banner--info" data-testid="silent">{{ c.lastHeardAt ? t('bills.silent', { counter: c.code, when: moment(c.lastHeardAt) }) : t('bills.neverHeard', { counter: c.code }) }}</div>
      }
      @if (figures(); as f) { <ws-today [of]="f" /> }

      @for (s of shifts(); track s.id) {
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

      @if (figures()?.started === false) {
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
      }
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
  /** Today in figures; null until they are there. */
  protected readonly figures = signal<Dashboard | null>(null);
  /** The last question was not answered: what is shown is from before. */
  protected readonly stale = signal(false);
  /** Shifts closed today, for those who may see a day's takings. */
  protected readonly shifts = signal<ShiftRow[]>([]);
  /** Batches past their date, and near it within the shop's number of days; null until loaded or when it cannot be read. */
  protected readonly expiry = signal<{ expired: number; expiring: number; days: number } | null>(null);
  /** Transfers sent to this branch that nobody has received yet. */
  protected readonly incoming = signal(0);
  /** The owner has still to say how big the turnover was. */
  protected readonly turnover = signal<TurnoverView | null>(null);
  protected inr = (amount: number) => formatInr(amount);
  protected diff = (s: ShiftRow) => Math.abs(s.counted - s.expected);
  protected time = (iso: string) => clock.format(new Date(iso));
  protected moment = (iso: string) => dayAndClock.format(new Date(iso)).replace(/\//g, '-');
  private asked = 0;
  private of = '';
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  constructor() {
    if (this.session.selected()?.role === 'owner') void this.api.get<TurnoverView>('/organisations/turnover').then((v) => this.turnover.set(v.due ? v : null), () => undefined);
    // The figures are the working branch's, like the lists they lead to.
    whenBranchChanges((branch) => {
      this.of = branch ? `?branchId=${branch.id}` : '';
      this.figures.set(null);
      this.shifts.set([]);
      this.stale.set(false);
      void this.loadToday();
      void this.loadExpiry(this.of);
      void this.loadIncoming(branch?.id ?? null);
    });
    const page = inject(DOCUMENT), gone = inject(DestroyRef);
    const again = () => void (page.visibilityState === 'visible' && this.asked > 0 && this.loadToday());
    // Not on the server, which draws the page once.
    afterNextRender(() => {
      const every = setInterval(again, AGAIN_MS);
      page.addEventListener('visibilitychange', again);
      gone.onDestroy(() => {
        clearInterval(every);
        page.removeEventListener('visibilitychange', again);
      });
    });
  }

  /** What is on the page stays until the new figures are there. An answer that comes late, or for another branch, is dropped. */
  private async loadToday(): Promise<void> {
    const no = ++this.asked;
    try {
      const figures = await this.api.get<Dashboard>(`/dashboard${this.of}`);
      if (no !== this.asked) return;
      this.figures.set(figures);
      this.stale.set(false);
      const shifts = figures.sales ? (await this.api.get<ShiftsDay>(`/sales/shifts${this.of}`)).shifts : [];
      if (no === this.asked) this.shifts.set(shifts);
    } catch {
      if (no === this.asked) this.stale.set(true);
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

  private async loadExpiry(of: string): Promise<void> {
    try {
      const list = await this.api.get<{ alertDays: number; expired: { batches: number }; expiring: { batches: number } }>(`/inventory/expiry${of}`);
      this.expiry.set({ expired: list.expired.batches, expiring: list.expiring.batches, days: list.alertDays });
    } catch {
      this.expiry.set(null);
    }
  }
}
