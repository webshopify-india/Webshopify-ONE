import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import type { BillingPeriod } from '@webshopify-one/contracts';
import { formatInr } from '@webshopify-one/i18n';
import type { AccountView, CheckoutStarted, PlanOffer, PlansOffer, SubscriptionView } from '../../core/account.types';
import { ApiError, ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { SessionStore } from '../../core/session.store';
import { ExportComponent } from './export.component';

/**
 * `/app/subscription` (ADR-012): the shop's plan, what the account may do
 * right now, and the paid plans on offer. A plan can be chosen only when it is
 * published with a price in force and a payment provider is configured;
 * otherwise the page says paid plans are not open yet. With the development
 * provider the payment is confirmed by a button here; a real gateway sends the
 * owner to its own page instead.
 */
@Component({
  selector: 'ws-subscription-page',
  imports: [ExportComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ws-page">
      <header>
        <h1 class="ws-page-title">{{ t('subscription.title') }}</h1>
        <p class="ws-page-subtitle">{{ t('subscription.subtitle') }}</p>
      </header>

      @if (notice(); as n) {
        <div class="ws-banner" role="status" [class.ws-banner--error]="n.kind === 'error'" [class.ws-banner--success]="n.kind === 'success'">{{ n.text }}</div>
      }

      @if (session.account(); as a) {
        <section class="ws-card ws-stack current" aria-labelledby="current-title">
          <h2 class="section-title" id="current-title">{{ t('subscription.current') }}</h2>
          @if (a.subscription; as s) {
            <div class="current__name">{{ planName(s) }}</div>
            <div class="ws-row">
              <span class="ws-pill" [class.ws-pill--online]="a.access.state === 'full'" [class.ws-pill--pending]="a.access.state === 'grace'" [class.ws-pill--muted]="a.access.state === 'read_only'">{{ t('subscription.state.' + a.access.state) }}</span>
              <span class="ws-help">{{ t('subscription.until', { date: date(s.periodEnd) }) }}</span>
              @if (a.access.canWrite) {
                <span class="ws-help">{{ t(a.access.daysLeft === 1 ? 'subscription.daysLeftOne' : 'subscription.daysLeft', { days: a.access.daysLeft }) }}</span>
              }
            </div>
          }
        </section>
      }

      @if (pending(); as c) {
        <section class="ws-card ws-card--dark test" aria-labelledby="test-title">
          <div>
            <h2 class="section-title" id="test-title">{{ t('subscription.test.title') }}</h2>
            <p class="test__text">{{ t('subscription.test.text') }}</p>
            <p class="test__amount num">{{ inr(c.amount) }} · {{ t('subscription.' + c.period) }}</p>
          </div>
          <div class="ws-row">
            <button type="button" class="ws-btn ws-btn--primary" (click)="confirm('succeeded')" [disabled]="busy()">{{ t('subscription.test.succeed') }}</button>
            <button type="button" class="ws-btn ws-btn--ghost" (click)="confirm('failed')" [disabled]="busy()">{{ t('subscription.test.fail') }}</button>
          </div>
        </section>
      }

      <section class="ws-stack" aria-labelledby="plans-title">
        <h2 class="section-title" id="plans-title">{{ t('subscription.plans') }}</h2>
        @if (loaded()) {
          @if (offers().length === 0) {
            <div class="ws-banner ws-banner--info">{{ t('subscription.none') }}</div>
          } @else {
            @if (!isOwner()) {
              <p class="ws-help">{{ t('subscription.ownerOnly') }}</p>
            }
            <div class="ws-grid">
              @for (plan of offers(); track plan.code) {
                <article class="ws-card ws-stack">
                  <h3 class="plan__name">{{ offerName(plan) }}</h3>
                  @for (price of plan.prices; track price.period) {
                    <div class="ws-row plan__price">
                      <span class="plan__amount"><strong class="num">{{ inr(price.amount) }}</strong><span class="ws-help">{{ t('subscription.' + price.period) }}</span></span>
                      <button
                        type="button"
                        class="ws-btn ws-btn--primary"
                        [attr.aria-label]="t('subscription.choose') + ': ' + offerName(plan) + ', ' + t('subscription.' + price.period)"
                        [disabled]="busy() || !isOwner() || !plan.purchasable"
                        (click)="choose(plan, price.period)"
                      >
                        {{ t('subscription.choose') }}
                      </button>
                    </div>
                  }
                </article>
              }
            </div>
          }
        } @else {
          <p class="ws-help" aria-busy="true">{{ t('common.loading') }}</p>
        }
      </section>

      @if (isOwner()) { <ws-export /> }
    </div>
  `,
  styles: `
    .section-title { font-size: 18px; line-height: 26px; font-weight: 600; }
    .current__name { font-size: 28px; line-height: 36px; font-weight: 600; }
    .plan__name { font-size: 20px; line-height: 28px; font-weight: 600; }
    .plan__price { justify-content: space-between; }
    .plan__amount { display: inline-flex; align-items: baseline; gap: var(--space-2); font-size: 20px; line-height: 28px; }
    .test { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; }
    .test__text { font-size: 14px; line-height: 20px; color: #a3b0bd; max-width: 560px; }
    .test__amount { margin-top: var(--space-2); font-size: 24px; line-height: 32px; font-weight: 600; }
  `,
})
export class SubscriptionPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(ApiService);

  protected readonly offers = signal<PlanOffer[]>([]);
  protected readonly loaded = signal(false);
  protected readonly busy = signal(false);
  protected readonly pending = signal<CheckoutStarted | null>(null);
  protected readonly notice = signal<{ kind: 'error' | 'success'; text: string } | null>(null);
  protected readonly isOwner = computed(() => this.session.selected()?.role === 'owner');

  protected t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected inr = (amount: number) => formatInr(amount, { decimals: Number.isInteger(amount) ? 0 : 2 });
  protected planName(s: SubscriptionView): string {
    return this.i18n.lang() === 'ta' && s.planNameTa ? s.planNameTa : s.planName;
  }
  protected offerName(plan: PlanOffer): string {
    return this.i18n.lang() === 'ta' && plan.nameTa ? plan.nameTa : plan.name;
  }
  protected date(iso: string): string {
    return new Date(iso).toLocaleDateString(this.i18n.lang() === 'ta' ? 'ta-IN' : 'en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  async ngOnInit(): Promise<void> {
    await this.session.refreshAccount();
    try {
      const offer = await this.api.get<PlansOffer>('/plans');
      this.offers.set(offer.plans);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.loaded.set(true);
    }
  }

  protected async choose(plan: PlanOffer, period: BillingPeriod): Promise<void> {
    this.busy.set(true);
    this.notice.set(null);
    try {
      const started = await this.api.post<CheckoutStarted>('/subscription/checkout', { planCode: plan.code, period });
      if (started.test) this.pending.set(started);
      else if (started.redirectUrl) window.location.assign(started.redirectUrl);
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  /** Development provider only: report the outcome the gateway would report. */
  protected async confirm(outcome: 'succeeded' | 'failed'): Promise<void> {
    const started = this.pending();
    if (!started) return;
    this.busy.set(true);
    try {
      const result = await this.api.post<AccountView & { status: string }>(`/subscription/checkout/${started.intentId}/test-confirm`, { outcome });
      this.pending.set(null);
      this.session.account.set({ subscription: result.subscription, access: result.access, history: result.history });
      this.notice.set(result.status === 'succeeded' ? { kind: 'success', text: this.t('subscription.activated') } : { kind: 'error', text: this.t('subscription.failed') });
    } catch (error) {
      this.notice.set({ kind: 'error', text: this.messageFor(error) });
    } finally {
      this.busy.set(false);
    }
  }

  private messageFor(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.code === 'PAYMENTS_NOT_CONFIGURED') return this.t('subscription.unavailable');
      if (error.status === 0) return this.t('errors.network');
      if (error.status === 403) return this.t('subscription.ownerOnly');
    }
    return this.t('errors.generic');
  }
}
