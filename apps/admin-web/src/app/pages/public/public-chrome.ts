import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { entryDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { filter } from 'rxjs';
import { I18nService } from '../../core/i18n.service';
import { SessionHint } from '../../core/session-hint';
import { publicPath, type PublicPage } from '../../core/site';

/** The Webshopify symbol beside the product's name: the same mark as on www.webshopify.in (OD-027). */
@Component({
  selector: 'ws-brand',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <img src="/brand/webshopify-symbol.png" width="205" height="111" alt="" decoding="async" />
    <span class="ph__name"
      ><strong>Webshopify One</strong>
      @if (label(); as text) {
        <small>{{ text }}</small>
      }
    </span>
  `,
  // In the component's stylesheet, not as a style attribute: the content policy allows no inline style (ADR-016).
  styles: ':host { display: contents; }',
})
export class Brand {
  /** The small line under the name; left out where the link's name must be the product's name alone. */
  readonly label = input<string | null>(null);
}

/**
 * Header of the public pages, after the main website's: the brand, a pill of
 * page links, then the language, sign-in and the start button. Narrow screens
 * get a menu instead of the links.
 *
 * On pages that have one address per language the language control is a link
 * to the other address; elsewhere it switches the language in place. Either
 * way the choice is remembered on the device.
 */
@Component({
  selector: 'ws-public-header',
  imports: [RouterLink, RouterLinkActive, Brand],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.is-scrolled]': 'scrolled()',
    '[class.is-open]': 'open()',
    '(document:keydown.escape)': 'close(true)',
  },
  template: `
    <header class="ph">
      <a class="skip-link" [attr.href]="skipHref()" (click)="skipToMain($event)">{{ t('entry.nav.skip') }}</a>
      <div class="pub__inner ph__inner">
        <a class="ph__brand" [routerLink]="homePath()"><ws-brand [label]="t('entry.nav.by')" /></a>

        <nav class="ph__nav" [attr.aria-label]="t('entry.nav.main')">
          <ul class="ph__list">
            <li>
              <a class="ph__link" [routerLink]="homePath()" fragment="today">{{ t('entry.nav.features') }}</a>
            </li>
            <li>
              <a class="ph__link" [routerLink]="homePath()" fragment="how">{{ t('entry.nav.demo') }}</a>
            </li>
            <li>
              <a class="ph__link" [routerLink]="pricingPath()" routerLinkActive="is-active" ariaCurrentWhenActive="page">{{ t('entry.nav.plans') }}</a>
            </li>
          </ul>
        </nav>

        <div class="ph__actions">
          @if (page(); as p) {
            <a class="ws-btn ws-btn--sm ph__lang" [routerLink]="otherPath(p)" (click)="i18n.set(other())" [attr.lang]="other()" [attr.hreflang]="other()">{{ otherName() }}</a>
          } @else {
            <button type="button" class="ws-btn ws-btn--sm ph__lang" (click)="i18n.set(other())" [attr.lang]="other()">{{ otherName() }}</button>
          }
          @if (hint.signedIn()) {
            <a class="ws-btn ws-btn--ghost ws-btn--sm ph__signin" routerLink="/app">{{ t('entry.nav.myShop') }}</a>
          } @else {
            <a class="ws-btn ws-btn--ghost ws-btn--sm ph__signin" routerLink="/sign-in">{{ t('entry.nav.signIn') }}</a>
          }
          @if (cta()) {
            <a class="ws-btn ws-btn--primary ws-btn--sm ph__cta" routerLink="/start">{{ t('entry.nav.start') }}</a>
          }
          <button #menuToggle type="button" class="ph__menu" [attr.aria-expanded]="open()" aria-controls="entry-menu" (click)="toggle()">
            <span class="visually-hidden">{{ t(open() ? 'entry.nav.closeMenu' : 'entry.nav.openMenu') }}</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              @if (open()) {
                <path d="M6 6l12 12M18 6L6 18" />
              } @else {
                <path d="M4 7h16M4 12h16M4 17h16" />
              }
            </svg>
          </button>
        </div>
      </div>

      <div id="entry-menu" #sheet class="ph__sheet" [class.is-open]="open()" [attr.inert]="open() ? null : ''">
        <nav class="pub__inner ph__sheet-inner" [attr.aria-label]="t('entry.nav.menu')">
          <ul class="ph__sheet-list">
            <li>
              <a class="ph__sheet-link" [routerLink]="homePath()" fragment="today">{{ t('entry.nav.features') }}</a>
            </li>
            <li>
              <a class="ph__sheet-link" [routerLink]="homePath()" fragment="how">{{ t('entry.nav.demo') }}</a>
            </li>
            <li>
              <a class="ph__sheet-link" [routerLink]="pricingPath()">{{ t('entry.nav.plans') }}</a>
            </li>
            <li>
              @if (hint.signedIn()) {
                <a class="ph__sheet-link" routerLink="/app">{{ t('entry.nav.myShop') }}</a>
              } @else {
                <a class="ph__sheet-link" routerLink="/sign-in">{{ t('entry.nav.signIn') }}</a>
              }
            </li>
          </ul>
          @if (cta()) {
            <a class="ws-btn ws-btn--primary" routerLink="/start">{{ t('entry.nav.start') }}</a>
          }
        </nav>
      </div>
    </header>
    <div class="ph__scrim" [class.is-open]="open()" (click)="close(false)" aria-hidden="true"></div>
  `,
})
export class PublicHeader {
  protected readonly i18n = inject(I18nService);
  protected readonly hint = inject(SessionHint);
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);

  readonly lang = input.required<Lang>();
  /** The public page this header sits on, when that page has an address per language; null switches in place. */
  readonly page = input<PublicPage | null>(null);
  /** The button to the start page; the start page itself leaves it out. */
  readonly cta = input(true);

  /** The menu of a narrow screen. */
  protected readonly open = signal(false);
  /** The page has moved under the header: the header gets its own background. */
  protected readonly scrolled = signal(false);
  private readonly menuToggle = viewChild<ElementRef<HTMLButtonElement>>('menuToggle');
  private readonly sheet = viewChild<ElementRef<HTMLElement>>('sheet');

  protected readonly other = computed<Lang>(() => (this.lang() === 'ta' ? 'en' : 'ta'));
  protected readonly otherName = computed(() => (this.other() === 'ta' ? 'தமிழ்' : 'English'));
  protected readonly homePath = computed(() => publicPath('home', this.lang()));
  protected readonly pricingPath = computed(() => publicPath('pricing', this.lang()));

  constructor() {
    const destroyRef = inject(DestroyRef);
    const navigated = this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe(() => this.close(false));
    destroyRef.onDestroy(() => navigated.unsubscribe());

    afterNextRender(() => {
      const view = this.document.defaultView;
      if (!view) return;
      const onScroll = () => this.scrolled.set(view.scrollY > 12);
      onScroll();
      view.addEventListener('scroll', onScroll, { passive: true });
      // The menu belongs to narrow screens: a window made wide again closes it.
      const wide = view.matchMedia('(min-width: 960px)');
      const onWide = () => wide.matches && this.close(false);
      wide.addEventListener('change', onWide);
      destroyRef.onDestroy(() => {
        view.removeEventListener('scroll', onScroll);
        wide.removeEventListener('change', onWide);
        this.document.documentElement.classList.remove('ws-menu-open');
      });
    });
  }

  protected t = (key: string) => translate(entryDictionaries, this.lang(), key);
  protected otherPath(page: PublicPage): string {
    return publicPath(page, this.other());
  }
  protected skipHref(): string {
    return mainAnchor(this.router.url);
  }
  protected skipToMain(event: Event): void {
    event.preventDefault();
    this.document.getElementById('main')?.focus();
  }

  protected toggle(): void {
    const next = !this.open();
    this.open.set(next);
    this.document.documentElement.classList.toggle('ws-menu-open', next);
    // Opened with the keyboard or by touch, the first link is where the person continues.
    if (next) setTimeout(() => this.sheet()?.nativeElement.querySelector<HTMLElement>('a')?.focus(), 30);
  }

  protected close(restoreFocus: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    this.document.documentElement.classList.remove('ws-menu-open');
    if (restoreFocus) this.menuToggle()?.nativeElement.focus();
  }
}

/** The address of the main content of the page at `url` (a bare `#main` would leave the page: the base address is `/`). */
export function mainAnchor(url: string): string {
  return `${url.split(/[?#]/)[0]}#main`;
}

/** Footer of the public pages: the brand, the product's own pages, and the way to the company behind it. */
@Component({
  selector: 'ws-public-footer',
  imports: [RouterLink, Brand],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="pf">
      <div class="pub__inner">
        <div class="pf__top">
          <div class="pf__brandcol">
            <a class="ph__brand" [routerLink]="homePath()"><ws-brand [label]="t('entry.nav.by')" /></a>
            <p class="pf__statement">{{ t('entry.hero.eyebrow') }}</p>
            <p class="pf__about">{{ t('entry.footer.note') }}</p>
          </div>
          <nav class="pf__col" [attr.aria-label]="t('entry.footer.product')">
            <h2 class="pf__h">{{ t('entry.footer.product') }}</h2>
            <ul>
              <li>
                <a [routerLink]="homePath()" fragment="today">{{ t('entry.nav.features') }}</a>
              </li>
              <li>
                <a [routerLink]="homePath()" fragment="how">{{ t('entry.nav.demo') }}</a>
              </li>
              <li>
                <a [routerLink]="pricingPath()">{{ t('entry.nav.plans') }}</a>
              </li>
              <li>
                <a routerLink="/start">{{ t('entry.hero.cta') }}</a>
              </li>
              <li>
                <a routerLink="/sign-in">{{ t('entry.nav.signIn') }}</a>
              </li>
            </ul>
          </nav>
          <nav class="pf__col" [attr.aria-label]="company">
            <h2 class="pf__h">{{ company }}</h2>
            <ul>
              <li><a href="https://www.webshopify.in/" rel="noopener">www.webshopify.in</a></li>
              <li>
                <a href="https://www.webshopify.in/services" rel="noopener">{{ t('entry.footer.services') }}</a>
              </li>
              <li>
                <a href="https://www.webshopify.in/contact" rel="noopener">{{ t('entry.footer.contact') }}</a>
              </li>
            </ul>
          </nav>
        </div>
        <div class="pf__bottom">
          <p>© {{ year }} {{ company }}</p>
          <p>{{ t('entry.footer.by') }}</p>
        </div>
      </div>
    </footer>
  `,
})
export class PublicFooter {
  readonly lang = input.required<Lang>();
  protected readonly company = 'Webshopify India';
  protected readonly year = new Date().getFullYear();
  protected readonly homePath = computed(() => publicPath('home', this.lang()));
  protected readonly pricingPath = computed(() => publicPath('pricing', this.lang()));
  protected t = (key: string) => translate(entryDictionaries, this.lang(), key);
}
