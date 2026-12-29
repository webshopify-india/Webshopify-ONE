import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { entryDictionaries, translate, type Lang } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';
import { SessionHint } from '../../core/session-hint';
import { publicPath, type PublicPage } from '../../core/site';

/**
 * Header of the public pages. On pages that have one address per language the
 * language control is a link to the other address; elsewhere it switches the
 * language in place. Either way the choice is remembered on the device.
 */
@Component({
  selector: 'ws-public-header',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="ph">
      <a class="skip-link" [attr.href]="skipHref()" (click)="skipToMain($event)">{{ t('entry.nav.skip') }}</a>
      <div class="pub__inner ph__inner">
        <a class="ph__wordmark" [routerLink]="homePath()" [attr.aria-label]="t('entry.nav.home')">Webshopify One</a>
        <nav class="ph__nav" [attr.aria-label]="t('entry.nav.main')">
          <a class="ph__link" [routerLink]="pricingPath()">{{ t('entry.nav.plans') }}</a>
          @if (page(); as p) {
            <a class="ph__link" [routerLink]="otherPath(p)" (click)="i18n.set(other())" [attr.lang]="other()" [attr.hreflang]="other()">{{ otherName() }}</a>
          } @else {
            <button type="button" class="ph__link" (click)="i18n.set(other())" [attr.lang]="other()">{{ otherName() }}</button>
          }
          @if (hint.signedIn()) {
            <a class="ph__link" routerLink="/app">{{ t('entry.nav.myShop') }}</a>
          } @else {
            <a class="ph__link" routerLink="/sign-in">{{ t('entry.nav.signIn') }}</a>
          }
          @if (cta()) {
            <a class="ws-btn ws-btn--primary ph__cta" routerLink="/start">{{ t('entry.nav.start') }}</a>
          }
        </nav>
      </div>
    </header>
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

  protected readonly other = computed<Lang>(() => (this.lang() === 'ta' ? 'en' : 'ta'));
  protected readonly otherName = computed(() => (this.other() === 'ta' ? 'தமிழ்' : 'English'));
  protected readonly homePath = computed(() => publicPath('home', this.lang()));
  protected readonly pricingPath = computed(() => publicPath('pricing', this.lang()));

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
}

/** The address of the main content of the page at `url` (a bare `#main` would leave the page: the base address is `/`). */
export function mainAnchor(url: string): string {
  return `${url.split(/[?#]/)[0]}#main`;
}

@Component({
  selector: 'ws-public-footer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="pf">
      <div class="pub__inner">
        <p>{{ t('entry.footer.by') }} · <a href="https://www.webshopify.in" rel="noopener">www.webshopify.in</a></p>
        <p>{{ t('entry.footer.note') }}</p>
      </div>
    </footer>
  `,
})
export class PublicFooter {
  readonly lang = input.required<Lang>();
  protected t = (key: string) => translate(entryDictionaries, this.lang(), key);
}
