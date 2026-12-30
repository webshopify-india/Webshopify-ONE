import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, afterNextRender, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { entryDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';
import { SeoService } from '../../core/seo.service';
import { publicPath } from '../../core/site';
import { PublicFooter, PublicHeader } from './public-chrome';

/**
 * The introduction at one.webshopify.in (ADR-011): `/` in English and `/ta`
 * in Tamil, prerendered. It says what the demo does today and what is still
 * in development, and leads to the start page. Nothing here is fetched.
 */
@Component({
  selector: 'ws-landing-page',
  imports: [RouterLink, PublicHeader, PublicFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pub">
      <ws-public-header [lang]="lang()" page="home" />
      <main id="main" tabindex="-1">
        <section class="hero">
          <div class="pub__inner">
            <p class="hero__eyebrow">{{ t('entry.hero.eyebrow') }}</p>
            <h1 class="hero__title">{{ t('entry.hero.title') }}</h1>
            <p class="hero__lead">{{ t('entry.hero.lead') }}</p>
            <div class="hero__actions">
              <a class="ws-btn ws-btn--primary ws-btn--lg" routerLink="/start">{{ t('entry.hero.cta') }}</a>
              <a class="ws-btn ws-btn--secondary ws-btn--lg" [routerLink]="pricingPath()">{{ t('entry.hero.plans') }}</a>
            </div>
            <p class="hero__note">{{ t('entry.hero.note') }}</p>
          </div>
        </section>

        <section class="band" aria-labelledby="today-title">
          <div class="pub__inner">
            <h2 class="band__title" id="today-title">{{ t('entry.today.title') }}</h2>
            <ul class="tiles tiles--three">
              @for (item of today; track item) {
                <li class="tile">
                  <h3 class="tile__title">{{ t('entry.today.' + item + '.title') }}</h3>
                  <p class="tile__text">{{ t('entry.today.' + item + '.text') }}</p>
                </li>
              }
            </ul>
          </div>
        </section>

        <section class="band band--muted" aria-labelledby="coming-title">
          <div class="pub__inner">
            <h2 class="band__title" id="coming-title">{{ t('entry.coming.title') }}</h2>
            <ul class="soon">
              @for (item of coming; track item) {
                <li class="soon__item">
                  <span>{{ t('entry.coming.' + item) }}</span>
                  <span class="ws-pill ws-pill--muted">{{ t('entry.coming.badge') }}</span>
                </li>
              }
            </ul>
          </div>
        </section>

        <section class="band" aria-labelledby="how-title">
          <div class="pub__inner">
            <h2 class="band__title" id="how-title">{{ t('entry.how.title') }}</h2>
            <ol class="steps3">
              @for (step of steps; track step) {
                <li class="steps3__item">
                  <h3 class="tile__title">{{ t('entry.how.' + step + '.title') }}</h3>
                  <p class="tile__text">{{ t('entry.how.' + step + '.text') }}</p>
                </li>
              }
            </ol>
          </div>
        </section>

        <section class="final" aria-labelledby="final-title">
          <div class="pub__inner">
            <div class="final__panel">
              <h2 class="final__title" id="final-title">{{ t('entry.final.title') }}</h2>
              <a class="ws-btn ws-btn--primary ws-btn--lg" routerLink="/start">{{ t('entry.hero.cta') }}</a>
            </div>
          </div>
        </section>
      </main>
      <ws-public-footer [lang]="lang()" />
    </div>
  `,
})
export class LandingPage implements OnInit, OnDestroy {
  private readonly i18n = inject(I18nService);
  private readonly seo = inject(SeoService);
  private readonly router = inject(Router);

  /** Bound from the route: `en` at `/`, `ta` at `/ta`. */
  readonly lang = input<Lang>('en');

  protected readonly pricingPath = computed(() => publicPath('pricing', this.lang()));
  protected readonly today = ['setup', 'people', 'products', 'stock', 'counter', 'language'];
  protected readonly coming = ['billing', 'kadan', 'purchases', 'website'];
  protected readonly steps = ['one', 'two', 'three'];

  protected t = (key: string) => translate(entryDictionaries, this.lang(), key);

  constructor() {
    // Tamil and English are equals: a device that prefers Tamil is taken to the Tamil address.
    afterNextRender(() => {
      if (this.lang() === 'en' && this.i18n.preferred() === 'ta') {
        void this.router.navigateByUrl(publicPath('home', 'ta'), { replaceUrl: true });
      }
    });
  }

  ngOnDestroy(): void {
    this.i18n.leavePage();
  }

  ngOnInit(): void {
    const lang = this.lang();
    this.i18n.use(lang);
    this.seo.page({ title: this.t('entry.meta.title'), description: this.t('entry.meta.description'), page: 'home', lang });
  }
}
