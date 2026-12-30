import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { entryDictionaries, translate } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';
import { SeoService } from '../../core/seo.service';
import { publicPath } from '../../core/site';
import { PublicFooter, PublicHeader } from '../public/public-chrome';

/**
 * Any address the product does not have. The server answers these with HTTP
 * 404 (app.routes.server.ts), so a mistyped or outdated link is never mistaken
 * for a page; this is what the visitor reads, in their language.
 */
@Component({
  selector: 'ws-not-found-page',
  imports: [RouterLink, PublicHeader, PublicFooter],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pub entry">
      <ws-public-header [lang]="i18n.lang()" />
      <main id="main" tabindex="-1">
        <div class="narrow">
          <header class="narrow__head">
            <p class="eyebrow">404</p>
            <h1 class="narrow__title">{{ t('notFound.title') }}</h1>
            <p class="narrow__lead">{{ t('notFound.text') }}</p>
          </header>
          <p class="cta-row">
            <a class="ws-btn ws-btn--primary ws-btn--lg" [routerLink]="homePath()">{{ t('notFound.home') }}</a>
          </p>
        </div>
      </main>
      <ws-public-footer [lang]="i18n.lang()" />
    </div>
  `,
})
export class NotFoundPage {
  protected readonly i18n = inject(I18nService);
  private readonly seo = inject(SeoService);
  protected readonly homePath = computed(() => publicPath('home', this.i18n.lang()));

  protected t = (key: string) => translate(entryDictionaries, this.i18n.lang(), key);

  constructor() {
    effect(() => this.seo.app(this.t('notFound.title')));
  }
}
