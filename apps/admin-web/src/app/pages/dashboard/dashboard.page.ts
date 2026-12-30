import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';

@Component({
  selector: 'ws-dashboard-page',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('dashboard.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('dashboard.welcome', { name: session.user()?.name || '' }) }}</p>
      </header>

      <section class="ws-grid" aria-label="{{ t('dashboard.title') }}">
        <article class="ws-card stat">
          <span class="stat__label">{{ t('dashboard.todaySales') }}</span>
          <span class="stat__value num">—</span>
          <span class="stat__note">{{ t('dashboard.afterBilling') }}</span>
        </article>
        <article class="ws-card stat">
          <span class="stat__label">{{ t('dashboard.kadanDue') }}</span>
          <span class="stat__value num">—</span>
          <span class="stat__note">{{ t('dashboard.afterBilling') }}</span>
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
export class DashboardPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);
  /** Items at or below their reorder level; null until loaded. */
  protected readonly lowStock = signal<number | null>(null);
  protected readonly negative = signal(0);
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);

  async ngOnInit(): Promise<void> {
    try {
      const [low, exceptions] = await Promise.all([this.api.get<unknown[]>('/inventory/low-stock'), this.api.get<unknown[]>('/inventory/exceptions')]);
      this.lowStock.set(low.length);
      this.negative.set(exceptions.length);
    } catch {
      this.lowStock.set(0);
    }
  }
}
