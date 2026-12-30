import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { entryDictionaries } from '@webshopify-one/i18n';
import { PublicFooter, PublicHeader, mainAnchor } from './public-chrome';

describe('mainAnchor', () => {
  it('points at the main content of the page itself, whatever the address carries', () => {
    expect(mainAnchor('/')).toBe('/#main');
    expect(mainAnchor('/ta')).toBe('/ta#main');
    expect(mainAnchor('/ta/pricing?x=1')).toBe('/ta/pricing#main');
    expect(mainAnchor('/app/products#main')).toBe('/app/products#main');
  });
});

describe('PublicHeader', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({ imports: [PublicHeader], providers: [provideRouter([])] }).compileComponents();
  });

  async function header(lang: 'en' | 'ta') {
    const fixture = TestBed.createComponent(PublicHeader);
    fixture.componentRef.setInput('lang', lang);
    fixture.componentRef.setInput('page', 'home');
    await fixture.whenStable();
    return fixture;
  }

  for (const lang of ['en', 'ta'] as const) {
    it(`names the product and the company behind it, and links each page in ${lang}`, async () => {
      const fixture = await header(lang);
      const el: HTMLElement = fixture.nativeElement;
      const t = entryDictionaries[lang];
      const home = lang === 'ta' ? '/ta' : '/';

      const brand = el.querySelector<HTMLAnchorElement>('a.ph__brand');
      expect(brand?.getAttribute('href')).toBe(home);
      expect(brand?.textContent).toContain('Webshopify One');
      expect(brand?.textContent).toContain(t['entry.nav.by']);
      // The symbol is decoration: the link is named by its words.
      expect(brand?.querySelector('img')?.getAttribute('alt')).toBe('');

      const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.ph__nav a')).map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
      expect(links).toEqual([
        [t['entry.nav.features'], `${home}#today`],
        [t['entry.nav.demo'], `${home}#how`],
        [t['entry.nav.plans'], lang === 'ta' ? '/ta/pricing' : '/pricing'],
      ]);
    });
  }

  it('keeps the menu of a narrow screen out of reach until it is opened, and Escape closes it', async () => {
    const fixture = await header('en');
    const el: HTMLElement = fixture.nativeElement;
    const sheet = el.querySelector<HTMLElement>('#entry-menu');
    const button = el.querySelector<HTMLButtonElement>('button.ph__menu');
    expect(button?.getAttribute('aria-controls')).toBe('entry-menu');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(sheet?.hasAttribute('inert')).toBe(true);

    button?.click();
    await fixture.whenStable();
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(sheet?.hasAttribute('inert')).toBe(false);
    expect(button?.textContent).toContain(entryDictionaries.en['entry.nav.closeMenu']);
    expect(document.documentElement.classList.contains('ws-menu-open')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await fixture.whenStable();
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(sheet?.hasAttribute('inert')).toBe(true);
    expect(document.documentElement.classList.contains('ws-menu-open')).toBe(false);
  });
});

describe('PublicFooter', () => {
  it('leads to the company behind the product without leaving its pages unlinked', async () => {
    await TestBed.configureTestingModule({ imports: [PublicFooter], providers: [provideRouter([])] }).compileComponents();
    const fixture = TestBed.createComponent(PublicFooter);
    fixture.componentRef.setInput('lang', 'ta');
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const hrefs = Array.from(el.querySelectorAll<HTMLAnchorElement>('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('https://www.webshopify.in/');
    expect(hrefs).toContain('https://www.webshopify.in/contact');
    expect(hrefs).toContain('/ta/pricing');
    expect(hrefs).toContain('/start');
    expect(el.textContent).toContain(`© ${new Date().getFullYear()} Webshopify India`);
  });
});
