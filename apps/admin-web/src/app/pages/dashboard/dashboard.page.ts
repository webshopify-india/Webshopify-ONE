import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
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
        @for (card of cards; track card.key) {
          <article class="ws-card stat">
            <span class="stat__label">{{ t(card.key) }}</span>
            <span class="stat__value num">—</span>
            <span class="stat__note">{{ t('dashboard.afterBilling') }}</span>
          </article>
        }
      </section>

      <section class="ws-card ws-stack">
        <h2 class="steps__title">{{ t('dashboard.nextSteps') }}</h2>
        <ol class="steps">
          <li class="steps__item">
            <div>
              <strong>{{ t('dashboard.step.terminal') }}</strong>
              <p class="ws-help">{{ t('dashboard.step.terminalHelp') }}</p>
            </div>
            <a class="ws-btn ws-btn--primary" routerLink="/terminals">{{ t('dashboard.go') }}</a>
          </li>
          <li class="steps__item">
            <div>
              <strong>{{ t('dashboard.step.products') }}</strong>
              <p class="ws-help">{{ t('dashboard.step.productsHelp') }}</p>
            </div>
            <a class="ws-btn ws-btn--primary" routerLink="/products/import">{{ t('dashboard.go') }}</a>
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
  protected readonly cards = [
    { key: 'dashboard.todaySales' },
    { key: 'dashboard.kadanDue' },
    { key: 'dashboard.lowStock' },
    { key: 'dashboard.onlineOrders' },
  ];
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
}
