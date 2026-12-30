import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { entryDictionaries } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';
import { LandingPage } from './landing.page';

describe('LandingPage', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [LandingPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  for (const lang of ['en', 'ta'] as const) {
    it(`renders the ${lang} address in ${lang} with one main heading, without choosing a language for the device`, async () => {
      const fixture = TestBed.createComponent(LandingPage);
      fixture.componentRef.setInput('lang', lang);
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;

      expect(el.querySelectorAll('h1')).toHaveLength(1);
      expect(el.querySelector('h1')?.textContent?.trim()).toBe(entryDictionaries[lang]['entry.hero.title']);
      expect(document.documentElement.lang).toBe(lang);
      expect(document.title).toBe(entryDictionaries[lang]['entry.meta.title']);
      expect(TestBed.inject(I18nService).chosen()).toBe(false);

      // The other language is one link away, at its own address.
      const other = el.querySelector<HTMLAnchorElement>('a[hreflang]');
      expect(other?.getAttribute('href')).toBe(lang === 'ta' ? '/' : '/ta');
      expect(other?.getAttribute('lang')).toBe(lang === 'ta' ? 'en' : 'ta');

      // What works today and what is still in development are told apart.
      expect(el.textContent).toContain(entryDictionaries[lang]['entry.today.title']);
      expect(el.textContent).toContain(entryDictionaries[lang]['entry.coming.title']);
      expect(el.querySelectorAll('.soon__item .ws-pill')).toHaveLength(4);
    });
  }
});
