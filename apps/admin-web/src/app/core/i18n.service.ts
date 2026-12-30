import { DOCUMENT, Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { adminDictionaries, isLang, translate, type Lang } from '@webshopify-one/i18n';

const KEY = 'wso.lang';
/** The same choice as a cookie, so the gateway can send `/` to the right language before any page loads (ADR-011). */
const COOKIE = 'wso_lang';
const YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Runtime language. Tamil and English are equals: a first visit follows the
 * browser's languages (Tamil when any of them is Tamil, English otherwise).
 * A choice made with a language control is kept on this device and, once
 * signed in, on the account (SessionStore), so another device starts the same
 * way. Public pages have one address per language: they show theirs with
 * `use()` and hand back to the device's choice with `leavePage()`.
 */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly document = inject(DOCUMENT);
  /** The language chosen on this device (a language control, or an account preference applied); null until one is. */
  readonly choice = signal<Lang | null>(this.stored());
  readonly chosen = computed(() => this.choice() !== null);
  /** The language on screen now. */
  readonly lang = signal<Lang>(this.preferred());
  readonly other = computed<Lang>(() => (this.lang() === 'ta' ? 'en' : 'ta'));

  constructor() {
    this.applyToDocument(this.lang());
    // A choice made before the cookie existed, or on a device whose cookie was cleared.
    const choice = this.choice();
    if (choice) this.writeCookie(choice);
  }

  t(key: string, params?: Record<string, string | number>): string {
    return translate(adminDictionaries, this.lang(), key, params);
  }

  /** Show a language now without making it the device's choice: a public page showing the language of its address. */
  use(lang: Lang): void {
    this.lang.set(lang);
    this.applyToDocument(lang);
  }

  /** Choose a language: shown now and remembered on this device. */
  set(lang: Lang): void {
    this.choice.set(lang);
    if (this.browser) localStorage.setItem(KEY, lang);
    this.writeCookie(lang);
    this.use(lang);
  }

  toggle(): void {
    this.set(this.other());
  }

  /** Leaving a page that showed its own language: go back to the device's choice if there is one, otherwise keep reading as before. */
  leavePage(): void {
    const choice = this.choice();
    if (choice && choice !== this.lang()) this.use(choice);
  }

  /** The language this device prefers: its choice, else the browser's; English when rendering on the server. */
  preferred(): Lang {
    const choice = this.choice();
    if (choice) return choice;
    if (!this.browser) return 'en';
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    return I18nService.fromBrowser(languages);
  }

  /** The language the browser asks for: Tamil if it is listed at all, English otherwise. */
  static fromBrowser(languages: readonly string[]): Lang {
    return languages.some((l) => /^ta(-|_|$)/i.test(l)) ? 'ta' : 'en';
  }

  private stored(): Lang | null {
    if (!this.browser) return null;
    const stored = localStorage.getItem(KEY);
    return isLang(stored) ? stored : null;
  }

  private applyToDocument(lang: Lang): void {
    this.document.documentElement.lang = lang;
  }

  /** Holds nothing but `ta` or `en`; it is read by the gateway only, for the address `/`. */
  private writeCookie(lang: Lang): void {
    if (!this.browser) return;
    const secure = this.document.location.protocol === 'https:' ? '; Secure' : '';
    this.document.cookie = `${COOKIE}=${lang}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`;
  }
}
