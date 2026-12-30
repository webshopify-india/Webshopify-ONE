import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, afterNextRender, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { entryDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';
import { SeoService } from '../../core/seo.service';
import { publicPath } from '../../core/site';
import { PublicFooter, PublicHeader } from './public-chrome';

/** A heading cut in two at its highlighted words; an accent that is not in the heading leaves it whole. */
export function splitAtAccent(title: string, accent: string): { lead: string; accent: string; tail: string } {
  const at = accent ? title.lastIndexOf(accent) : -1;
  if (at < 0) return { lead: title, accent: '', tail: '' };
  return { lead: title.slice(0, at), accent, tail: title.slice(at + accent.length) };
}

/**
 * The introduction at one.webshopify.in (ADR-011): `/` in English and `/ta`
 * in Tamil, prerendered. It says what the demo does today and what is still
 * in development, and leads to the start page. Nothing here is fetched.
 *
 * The picture in the hero is a real screen of the product with sample data
 * (scripts/design/entry-screens.mjs makes it from the browser suite's own
 * screenshots), never a drawing of something that is not built.
 */
@Component({
  selector: 'ws-landing-page',
  imports: [RouterLink, PublicHeader, PublicFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pub entry">
      <ws-public-header [lang]="lang()" page="home" />
      <main id="main" tabindex="-1">
        <section class="hero">
          <div class="hero__grid" aria-hidden="true"></div>
          <div class="pub__inner hero__inner">
            <div class="hero__copy">
              <p class="eyebrow">{{ t('entry.hero.eyebrow') }}</p>
              <h1 class="hero__title">{{ title().lead }}<span class="gradient-text">{{ title().accent }}</span>{{ title().tail }}</h1>
              <p class="hero__lead">{{ t('entry.hero.lead') }}</p>
              <div class="hero__actions">
                <a class="ws-btn ws-btn--primary ws-btn--lg" routerLink="/start"
                  >{{ t('entry.hero.cta') }}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                </a>
                <a class="ws-btn ws-btn--secondary ws-btn--lg" [routerLink]="pricingPath()">{{ t('entry.hero.plans') }}</a>
              </div>
              <p class="hero__note">{{ t('entry.hero.note') }}</p>
            </div>
            <figure class="shot">
              <div class="panel shot__frame">
                <div class="shot__bar" aria-hidden="true"><i></i><i></i><i></i><span>one.webshopify.in/app/products</span></div>
                <img [src]="'/screens/products-' + lang() + '.webp'" width="1280" height="720" [alt]="t('entry.hero.shotAlt')" decoding="async" fetchpriority="high" />
              </div>
              <figcaption class="micro">{{ t('entry.hero.shotCaption') }}</figcaption>
            </figure>
          </div>
        </section>

        <section class="section section--line" id="today" aria-labelledby="today-title">
          <div class="pub__inner">
            <header class="section-head">
              <p class="eyebrow">{{ t('entry.today.eyebrow') }}</p>
              <h2 class="h2" id="today-title">{{ t('entry.today.title') }}</h2>
            </header>
            <ul class="tiles tiles--three tiles--numbered">
              @for (item of today; track item) {
                <li class="tile">
                  <h3 class="tile__title">{{ t('entry.today.' + item + '.title') }}</h3>
                  <p class="tile__text">{{ t('entry.today.' + item + '.text') }}</p>
                </li>
              }
            </ul>
          </div>
        </section>

        <section class="section section--line section--tint" id="coming" aria-labelledby="coming-title">
          <div class="pub__inner">
            <header class="section-head">
              <p class="eyebrow">{{ t('entry.coming.eyebrow') }}</p>
              <h2 class="h2" id="coming-title">{{ t('entry.coming.title') }}</h2>
            </header>
            <ul class="soon">
              @for (item of coming; track item) {
                <li class="soon__item">
                  <span>{{ t('entry.coming.' + item) }}</span>
                  <span class="tag-roadmap">{{ t('entry.coming.badge') }}</span>
                </li>
              }
            </ul>
          </div>
        </section>

        <section class="section section--line" id="how" aria-labelledby="how-title">
          <div class="pub__inner">
            <header class="section-head">
              <p class="eyebrow">{{ t('entry.how.eyebrow') }}</p>
              <h2 class="h2" id="how-title">{{ t('entry.how.title') }}</h2>
            </header>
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
          <div class="pub__inner final__inner">
            <p class="eyebrow">{{ t('entry.final.eyebrow') }}</p>
            <h2 class="final__title gradient-text" id="final-title">{{ t('entry.final.title') }}</h2>
            <div class="cta-row">
              <a class="ws-btn ws-btn--primary ws-btn--lg" routerLink="/start">{{ t('entry.hero.cta') }}</a>
              <a class="ws-btn ws-btn--secondary ws-btn--lg" [routerLink]="pricingPath()">{{ t('entry.hero.plans') }}</a>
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
  /** The heading with its last words highlighted; the two pieces always read as the one heading. */
  protected readonly title = computed(() => splitAtAccent(this.t('entry.hero.title'), this.t('entry.hero.accent')));
  protected readonly today = ['setup', 'people', 'products', 'stock', 'counter', 'language'];
  protected readonly coming = ['billing', 'kadan', 'purchases', 'website'];
  protected readonly steps = ['one', 'two', 'three'];

  protected t = (key: string) => translate(entryDictionaries, this.lang(), key);

  constructor() {
    // Tamil and English are equals: a device that prefers Tamil is taken to the Tamil address.
    // The gateway does this before the page loads (ADR-011); this covers a server without one.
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
