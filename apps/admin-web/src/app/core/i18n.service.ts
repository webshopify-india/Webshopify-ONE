import { DOCUMENT, Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { adminDictionaries, isLang, translate, type Lang } from '@webshopify-one/i18n';

const KEY = 'wso.lang';

/** Runtime language (Tamil by default); reactive through signals so templates update on toggle. */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly document = inject(DOCUMENT);
  readonly lang = signal<Lang>(this.initial());
  readonly other = computed<Lang>(() => (this.lang() === 'ta' ? 'en' : 'ta'));

  constructor() {
    this.applyToDocument(this.lang());
  }

  t(key: string, params?: Record<string, string | number>): string {
    return translate(adminDictionaries, this.lang(), key, params);
  }

  set(lang: Lang): void {
    this.lang.set(lang);
    if (this.browser) localStorage.setItem(KEY, lang);
    this.applyToDocument(lang);
  }

  toggle(): void {
    this.set(this.other());
  }

  private initial(): Lang {
    if (!this.browser) return 'ta';
    const stored = localStorage.getItem(KEY);
    return isLang(stored) ? stored : 'ta';
  }

  private applyToDocument(lang: Lang): void {
    this.document.documentElement.lang = lang;
  }
}
