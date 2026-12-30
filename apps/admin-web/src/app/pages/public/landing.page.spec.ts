import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { entryDictionaries } from '@webshopify-one/i18n';
import { I18nService } from '../../core/i18n.service';
import { LandingPage, splitAtAccent } from './landing.page';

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
      expect(el.querySelectorAll('.soon__item .tag-roadmap')).toHaveLength(4);
      expect(el.querySelectorAll('.tiles .tile')).toHaveLength(6);

      // The highlighted words are part of the one heading, and the picture is described for people who cannot see it.
      expect(el.querySelector('h1 .gradient-text')?.textContent).toBe(entryDictionaries[lang]['entry.hero.accent']);
      const shot = el.querySelector<HTMLImageElement>('.shot img');
      expect(shot?.getAttribute('src')).toBe(`/screens/products-${lang}.webp`);
      expect(shot?.getAttribute('alt')).toBe(entryDictionaries[lang]['entry.hero.shotAlt']);
    });
  }
});

describe('splitAtAccent', () => {
  it('cuts a heading at its highlighted words and always reads back as the heading', () => {
    expect(splitAtAccent('Billing and stock in one place', 'in one place')).toEqual({ lead: 'Billing and stock ', accent: 'in one place', tail: '' });
    expect(splitAtAccent('One place for one shop', 'one')).toEqual({ lead: 'One place for ', accent: 'one', tail: ' shop' });
    for (const [title, accent] of [
      ['Billing and stock in one place', 'in one place'],
      ['Billing and stock', 'missing words'],
      ['Billing and stock', ''],
    ]) {
      const parts = splitAtAccent(title, accent);
      expect(parts.lead + parts.accent + parts.tail).toBe(title);
    }
  });
});
