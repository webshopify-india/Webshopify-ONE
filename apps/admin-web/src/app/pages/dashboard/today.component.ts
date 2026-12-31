import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Dashboard } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';

/** What stands behind the figures of today: how it was paid, what sold, what runs out. */
@Component({
  selector: 'ws-today',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="parts">
      @if (of().sales; as s) {
        @if (s.byMode.length) {
          <section class="ws-card" aria-labelledby="mix-title" data-testid="mix">
            <h2 id="mix-title">{{ t('dashboard.mix') }}</h2>
            <ul>
              @for (m of s.byMode; track m.mode) {
                <li><span>{{ t('bills.mode.' + m.mode) }}</span><span class="num">{{ inr(m.amount) }}</span><span class="bar" aria-hidden="true"><span [style.width.%]="share(m.amount)"></span></span></li>
              }
            </ul>
          </section>
        }
        @if (s.top.length) {
          <section class="ws-card" aria-labelledby="top-title" data-testid="top">
            <h2 id="top-title">{{ t('dashboard.top') }}</h2>
            <ol>
              @for (i of s.top; track i.variantId) { <li><span class="name">{{ nameOf(i) }} <small class="num">{{ qty(i.qty) }} {{ i.unit }}</small></span><span class="num">{{ inr(i.amount) }}</span></li> }
            </ol>
          </section>
        }
      }
      @if (of().stock; as s) {
        @if (s.items.length) {
          <section class="ws-card" aria-labelledby="low-title" data-testid="low">
            <h2 id="low-title">{{ t('dashboard.runsOut') }}</h2>
            <ul>
              @for (i of s.items; track i.variantId) { <li><span class="name">{{ nameOf(i) }}</span><span class="num" [class.none]="i.onHand <= 0">{{ qty(i.onHand) }} {{ i.unit }}</span></li> }
            </ul>
            @if (s.low > s.items.length) { <a routerLink="/app/stock">{{ t('dashboard.more', { count: s.low - s.items.length }) }}</a> }
          </section>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: var(--space-4); align-items: start; }
    h2 { margin: 0 0 var(--space-2); font-size: 16px; line-height: 24px; }
    ul, ol { margin: 0; padding: 0; list-style: none; }
    li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 var(--space-3); padding: var(--space-2) 0; border-top: 1px solid var(--border); }
    li:first-child { border-top: 0; }
    .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    small { color: var(--ink-muted); white-space: nowrap; }
    .none { color: var(--red-600); font-weight: 600; }
    .bar { flex-basis: 100%; height: 6px; margin-top: var(--space-1); border-radius: 3px; background: var(--border); overflow: hidden; }
    .bar span { display: block; height: 100%; background: var(--brand-600); }
  `,
})
export class TodayComponent {
  readonly of = input.required<Dashboard>();
  private readonly i18n = inject(I18nService);
  private readonly paid = computed(() => this.of().sales?.byMode.reduce((n, m) => n + m.amount, 0) ?? 0);
  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount);
  protected qty = (n: number) => String(Math.round(n * 1000) / 1000).replace('-', '−');
  protected share = (amount: number) => (this.paid() ? (amount / this.paid()) * 100 : 0);
  protected nameOf = (i: { name: string; nameTa: string | null }) => (this.i18n.lang() === 'ta' && i.nameTa ? i.nameTa : i.name);
}
