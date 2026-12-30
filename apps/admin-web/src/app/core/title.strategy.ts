import { Injectable, effect, inject, signal } from '@angular/core';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';
import { I18nService } from './i18n.service';
import { SeoService } from './seo.service';

/**
 * Titles for pages behind sign-in. A route names a dictionary key as its
 * title; the page gets that title in the language on screen, follows a
 * language change, and is marked as not for search engines. Public pages name
 * no key and write their own head tags.
 */
@Injectable({ providedIn: 'root' })
export class AppTitleStrategy extends TitleStrategy {
  private readonly i18n = inject(I18nService);
  private readonly seo = inject(SeoService);
  private readonly key = signal<string | null>(null);

  constructor() {
    super();
    effect(() => {
      const key = this.key();
      if (key) this.seo.app(this.i18n.t(key));
    });
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.key.set(this.buildTitle(snapshot) ?? null);
  }
}
