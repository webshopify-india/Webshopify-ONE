import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, afterNextRender, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { entryDictionaries, formatInr, translate, type Lang } from '@webshopify-one/i18n';
import type { PlanOffer, PlansOffer } from '../../core/account.types';
import { ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { rememberIntent } from '../../core/intent';
import { SeoService } from '../../core/seo.service';
import { publicPath } from '../../core/site';
import { PublicFooter, PublicHeader } from './public-chrome';

/**
 * Plans at `/pricing` and `/ta/pricing` (ADR-011, ADR-012). The demo card is
 * part of the prerendered page. Paid plans come from the API after the page
 * loads, and a price appears only when the owner has approved it (OD-007);
 * until then the page says so plainly.
 */
@Component({
  selector: 'ws-pricing-page',
  imports: [RouterLink, PublicHeader, PublicFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pub entry">
      <ws-public-header [lang]="lang()" page="pricing" />
      <main id="main" tabindex="-1">
        <section class="hero hero--plain">
          <div class="hero__grid" aria-hidden="true"></div>
          <div class="pub__inner hero__inner">
            <div class="hero__copy">
              <p class="eyebrow">Webshopify One</p>
              <h1 class="hero__title">{{ t('entry.pricing.title') }}</h1>
              <p class="hero__lead">{{ t('entry.pricing.lead') }}</p>
            </div>
          </div>
        </section>
        <section class="section section--line">
          <div class="pub__inner">
            <ul class="tiles">
              <li class="tile tile--featured">
                <h2 class="tile__title">{{ t('entry.pricing.demo.title') }}</h2>
                <p class="tile__price">{{ t('entry.pricing.demo.price') }}</p>
                <p class="tile__text">{{ t('entry.pricing.demo.text') }}</p>
                <p class="tile__actions"><a class="ws-btn ws-btn--primary" routerLink="/start">{{ t('entry.pricing.demo.cta') }}</a></p>
              </li>
              @for (plan of plans(); track plan.code) {
                <li class="tile">
                  <h2 class="tile__title">{{ planName(plan) }}</h2>
                  @for (price of plan.prices; track price.period) {
                    <p class="tile__price">{{ inr(price.amount) }} <small>{{ t(price.period === 'annual' ? 'entry.pricing.perYear' : 'entry.pricing.perMonth') }}</small></p>
                  }
                  @if (plan.purchasable) {
                    <p class="tile__actions"><a class="ws-btn ws-btn--secondary" routerLink="/start" (click)="choosePaid()">{{ t('entry.pricing.choose') }}</a></p>
                  }
                </li>
              }
            </ul>
            @if (loaded() && plans().length === 0) {
              <p class="ws-banner ws-banner--info tiles__note">{{ t('entry.pricing.none') }}</p>
            }
          </div>
        </section>
      </main>
      <ws-public-footer [lang]="lang()" />
    </div>
  `,
})
export class PricingPage implements OnInit, OnDestroy {
  private readonly i18n = inject(I18nService);
  private readonly seo = inject(SeoService);
  private readonly router = inject(Router);
  private readonly api = inject(ApiService);

  readonly lang = input<Lang>('en');
  protected readonly plans = signal<PlanOffer[]>([]);
  protected readonly loaded = signal(false);

  protected t = (key: string) => translate(entryDictionaries, this.lang(), key);
  protected inr = (amount: number) => formatInr(amount, { decimals: Number.isInteger(amount) ? 0 : 2 });
  protected planName(plan: PlanOffer): string {
    return this.lang() === 'ta' && plan.nameTa ? plan.nameTa : plan.name;
  }
  protected choosePaid(): void {
    rememberIntent('paid');
  }

  constructor() {
    afterNextRender(() => {
      if (this.lang() === 'en' && this.i18n.preferred() === 'ta') {
        void this.router.navigateByUrl(publicPath('pricing', 'ta'), { replaceUrl: true });
        return;
      }
      void this.load();
    });
  }

  ngOnDestroy(): void {
    this.i18n.leavePage();
  }

  ngOnInit(): void {
    const lang = this.lang();
    this.i18n.use(lang);
    this.seo.page({ title: this.t('entry.pricing.meta.title'), description: this.t('entry.pricing.meta.description'), page: 'pricing', lang });
  }

  private async load(): Promise<void> {
    try {
      const offer = await this.api.get<PlansOffer>('/plans');
      this.plans.set(offer.plans);
    } catch {
      this.plans.set([]);
    } finally {
      this.loaded.set(true);
    }
  }
}
