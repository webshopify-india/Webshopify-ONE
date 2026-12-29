import { DOCUMENT, Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { adminDictionaries, isLang, translate, type Lang } from '@webshopify-one/i18n';

const KEY = 'wso.lang';

/**
 * Runtime language. Tamil and English are equals: a first visit follows the
 * browser's languages (Tamil when any of them is Tamil, English otherwise).
 * A choice made with the toggle is kept on this device and, once signed in,
 * on the account (SessionStore), so another device starts the same way.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly document = inject(DOCUMENT);
  /** True once a language was chosen on this device (toggle, or an account preference applied). */
  readonly chosen = signal(this.browser && isLang(localStorage.getItem(KEY)));
  readonly lang = signal<Lang>(this.initial());
  readonly other = computed<Lang>(() => (this.lang() === 'ta' ? 'en' : 'ta'));

  constructor() {
    this.applyToDocument(this.lang());
  }

  t(key: string, params?: Record<string, string | number>): string {
    return translate(adminDictionaries, this.lang(), key, params);
  }

  /** Use a language as an explicit choice, remembered on this device. */
  set(lang: Lang): void {
    this.lang.set(lang);
    this.chosen.set(true);
    if (this.browser) localStorage.setItem(KEY, lang);
    this.applyToDocument(lang);
  }

  toggle(): void {
    this.set(this.other());
  }

  /** The language the browser asks for: Tamil if it is listed at all, English otherwise. */
  static fromBrowser(languages: readonly string[]): Lang {
    return languages.some((l) => /^ta(-|_|$)/i.test(l)) ? 'ta' : 'en';
  }

  private initial(): Lang {
    if (!this.browser) return 'en';
    const stored = localStorage.getItem(KEY);
    if (isLang(stored)) return stored;
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    return I18nService.fromBrowser(languages);
  }

  private applyToDocument(lang: Lang): void {
    this.document.documentElement.lang = lang;
  }
}
