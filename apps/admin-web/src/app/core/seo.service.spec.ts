import { TestBed } from '@angular/core/testing';
import { SeoService } from './seo.service';

const links = (rel: string) => Array.from(document.head.querySelectorAll<HTMLLinkElement>(`link[rel="${rel}"][data-ws-seo]`));
const meta = (selector: string) => document.head.querySelector<HTMLMetaElement>(`meta[${selector}]`)?.content;

describe('SeoService', () => {
  let seo: SeoService;

  beforeEach(() => {
    document.head.querySelectorAll('[data-ws-seo]').forEach((el) => el.remove());
    seo = TestBed.inject(SeoService);
  });

  it('gives the Tamil home page its own canonical address and names both languages', () => {
    seo.page({ title: 'T', description: 'D', page: 'home', lang: 'ta' });
    expect(document.title).toBe('T');
    expect(meta('name="description"')).toBe('D');
    expect(meta('name="robots"')).toBe('index, follow');
    expect(meta('property="og:url"')).toBe('https://one.webshopify.in/ta');
    expect(meta('property="og:locale"')).toBe('ta_IN');
    expect(meta('property="og:image"')).toBe('https://one.webshopify.in/brand/share-ta.png');
    expect(meta('name="twitter:card"')).toBe('summary_large_image');
    expect(links('canonical').map((l) => l.getAttribute('href'))).toEqual(['https://one.webshopify.in/ta']);
    expect(links('alternate').map((l) => [l.getAttribute('hreflang'), l.getAttribute('href')])).toEqual([
      ['en-IN', 'https://one.webshopify.in/'],
      ['ta-IN', 'https://one.webshopify.in/ta'],
      ['x-default', 'https://one.webshopify.in/'],
    ]);
    const data = JSON.parse(document.head.querySelector('script[type="application/ld+json"][data-ws-seo]')?.textContent ?? '{}');
    expect(data['@type']).toBe('WebSite');
    expect(data.url).toBe('https://one.webshopify.in/');
  });

  it('replaces the tags of the previous page instead of adding to them', () => {
    seo.page({ title: 'Home', description: 'D', page: 'home', lang: 'en' });
    seo.page({ title: 'Plans', description: 'D2', page: 'pricing', lang: 'en' });
    expect(links('canonical').map((l) => l.getAttribute('href'))).toEqual(['https://one.webshopify.in/pricing']);
    expect(links('alternate')).toHaveLength(3);
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    // Structured data describes the site: home page only.
    expect(document.head.querySelector('script[data-ws-seo]')).toBeNull();
  });

  it('marks application pages as not for search engines and removes the public tags', () => {
    seo.page({ title: 'Home', description: 'D', page: 'home', lang: 'en' });
    seo.app('Products');
    expect(document.title).toBe('Products · Webshopify One');
    expect(meta('name="robots"')).toBe('noindex, nofollow');
    expect(links('canonical')).toHaveLength(0);
    expect(links('alternate')).toHaveLength(0);
    expect(document.head.querySelector('script[data-ws-seo]')).toBeNull();
  });
});
