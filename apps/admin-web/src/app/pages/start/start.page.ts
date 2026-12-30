import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { entryDictionaries, translate } from '@webshopify-one/i18n';
import type { PlansOffer } from '../../core/account.types';
import { ApiService } from '../../core/api.service';
import { I18nService } from '../../core/i18n.service';
import { rememberIntent, type AccountIntent } from '../../core/intent';
import { SeoService } from '../../core/seo.service';
import { publicPath } from '../../core/site';
import { PublicFooter, PublicHeader } from '../public/public-chrome';

/**
 * `/start` (OD-023): choose a 5-day demo or a paid plan, then sign in. The
 * demo length and whether paid plans and sign-up are open come from the API,
 * so this page never promises what the catalogue does not offer.
 */
@Component({
  selector: 'ws-start-page',
  imports: [RouterLink, PublicHeader, PublicFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pub entry">
      <ws-public-header [lang]="i18n.lang()" [cta]="false" />
      <main id="main" tabindex="-1">
        <div class="narrow">
          <header class="narrow__head">
            <p class="eyebrow">Webshopify One</p>
            <h1 class="narrow__title">{{ t('start.title') }}</h1>
            <p class="narrow__lead">{{ t('start.lead') }}</p>
          </header>

          @if (offer(); as o) {
            @if (!o.signupOpen) {
              <p class="ws-banner ws-banner--warn closed">{{ t('start.closed') }}</p>
            }
            <ul class="tiles">
              @if (o.demo; as demo) {
                <li class="tile tile--featured">
                  <h2 class="tile__title">{{ t('start.demo.title', { days: demo.days }) }}</h2>
                  <p class="tile__price">{{ t('start.demo.price') }}</p>
                  <p class="tile__text">{{ t('start.demo.text', { days: demo.days }) }}</p>
                  <p class="tile__actions">
                    <button type="button" class="ws-btn ws-btn--primary ws-btn--lg" (click)="begin('demo')" [disabled]="!o.signupOpen">{{ t('start.demo.cta') }}</button>
                  </p>
                </li>
              }
              <li class="tile">
                <h2 class="tile__title">{{ t('start.paid.title') }}</h2>
                <p class="tile__text">{{ t(paidOpen() ? 'start.paid.text' : 'start.paid.closed') }}</p>
                <p class="tile__actions">
                  <button type="button" class="ws-btn ws-btn--secondary ws-btn--lg" (click)="begin('paid')" [disabled]="!o.signupOpen || !paidOpen()">{{ t('start.paid.cta') }}</button>
                </p>
              </li>
            </ul>
          } @else if (failed()) {
            <p class="ws-banner ws-banner--error">{{ i18n.t('errors.network') }}</p>
          } @else {
            <p class="ws-help" aria-busy="true">{{ i18n.t('common.loading') }}</p>
          }

          <p class="narrow__foot">
            {{ t('start.haveAccount') }} <a routerLink="/sign-in">{{ t('entry.nav.signIn') }}</a> · <a [routerLink]="homePath()">{{ t('start.back') }}</a>
          </p>
        </div>
      </main>
      <ws-public-footer [lang]="i18n.lang()" />
    </div>
  `,
  styles: '.closed { margin-bottom: 24px; }',
})
export class StartPage implements OnInit {
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly seo = inject(SeoService);

  protected readonly offer = signal<PlansOffer | null>(null);
  protected readonly failed = signal(false);
  protected readonly paidOpen = computed(() => (this.offer()?.plans ?? []).some((p) => p.purchasable));
  protected readonly homePath = computed(() => publicPath('home', this.i18n.lang()));

  protected t = (key: string, params?: Record<string, string | number>) => translate(entryDictionaries, this.i18n.lang(), key, params);

  constructor() {
    // The title follows the language on screen; the page is a step into the application, so it is not offered to search engines.
    effect(() => this.seo.app(this.t('start.title')));
  }

  async ngOnInit(): Promise<void> {
    try {
      this.offer.set(await this.api.get<PlansOffer>('/plans'));
    } catch {
      this.failed.set(true);
    }
  }

  /** Remember the choice, then sign in; a person who is already signed in goes straight on. */
  protected begin(intent: AccountIntent): void {
    rememberIntent(intent);
    void this.router.navigateByUrl('/sign-in');
  }
}
