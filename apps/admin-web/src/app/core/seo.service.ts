import { DOCUMENT, Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import type { Lang } from '@webshopify-one/i18n';
import { SITE_NAME, SITE_ORIGIN, publicPath, type PublicPage } from './site';

const MARK = 'data-ws-seo';
const LOCALE: Record<Lang, string> = { en: 'en_IN', ta: 'ta_IN' };
const HREFLANG: Record<Lang, string> = { en: 'en-IN', ta: 'ta-IN' };

/**
 * Head tags (ADR-011). Public pages get a title, a description, a canonical
 * address, links naming the other language and Open Graph tags; the home
 * page also describes the site as structured data. Everything else is marked
 * as not for search engines.
 * Works during prerendering and in the browser.
 */
@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);

  /** A public page: indexable, with its address in each language. */
  page(input: { title: string; description: string; page: PublicPage; lang: Lang }): void {
    const url = SITE_ORIGIN + publicPath(input.page, input.lang);
    this.title.setTitle(input.title);
    this.meta.updateTag({ name: 'description', content: input.description });
    this.meta.updateTag({ name: 'robots', content: 'index, follow' });
    this.meta.updateTag({ property: 'og:type', content: 'website' });
    this.meta.updateTag({ property: 'og:site_name', content: SITE_NAME });
    this.meta.updateTag({ property: 'og:title', content: input.title });
    this.meta.updateTag({ property: 'og:description', content: input.description });
    this.meta.updateTag({ property: 'og:url', content: url });
    this.meta.updateTag({ property: 'og:locale', content: LOCALE[input.lang] });
    // The picture a messaging app shows beside the link: one per language (scripts/design/share-image.mjs).
    this.meta.updateTag({ property: 'og:image', content: `${SITE_ORIGIN}/brand/share-${input.lang}.png` });
    this.meta.updateTag({ property: 'og:image:width', content: '1200' });
    this.meta.updateTag({ property: 'og:image:height', content: '630' });
    this.meta.updateTag({ property: 'og:image:alt', content: input.title });
    this.meta.updateTag({ name: 'twitter:card', content: 'summary_large_image' });
    this.links([
      { rel: 'canonical', href: url },
      { rel: 'alternate', hreflang: HREFLANG.en, href: SITE_ORIGIN + publicPath(input.page, 'en') },
      { rel: 'alternate', hreflang: HREFLANG.ta, href: SITE_ORIGIN + publicPath(input.page, 'ta') },
      { rel: 'alternate', hreflang: 'x-default', href: SITE_ORIGIN + publicPath(input.page, 'en') },
    ]);
    this.structuredData(
      input.page === 'home'
        ? {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: SITE_NAME,
            url: `${SITE_ORIGIN}/`,
            inLanguage: [HREFLANG.en, HREFLANG.ta],
            publisher: { '@type': 'Organization', name: 'Webshopify India', url: 'https://www.webshopify.in' },
          }
        : null,
    );
  }

  /** A page for people who are signing in or signed in: never offered to search engines. */
  app(title: string): void {
    this.title.setTitle(`${title} · ${SITE_NAME}`);
    this.meta.updateTag({ name: 'robots', content: 'noindex, nofollow' });
    this.links([]);
    this.structuredData(null);
  }

  private links(links: Array<{ rel: string; href: string; hreflang?: string }>): void {
    const head = this.document.head;
    head.querySelectorAll(`link[${MARK}]`).forEach((el) => el.remove());
    for (const link of links) {
      const el = this.document.createElement('link');
      el.setAttribute('rel', link.rel);
      if (link.hreflang) el.setAttribute('hreflang', link.hreflang);
      el.setAttribute('href', link.href);
      el.setAttribute(MARK, '');
      head.appendChild(el);
    }
  }

  private structuredData(data: Record<string, unknown> | null): void {
    const head = this.document.head;
    head.querySelectorAll(`script[${MARK}]`).forEach((el) => el.remove());
    if (!data) return;
    const el = this.document.createElement('script');
    el.setAttribute('type', 'application/ld+json');
    el.setAttribute(MARK, '');
    el.textContent = JSON.stringify(data);
    head.appendChild(el);
  }
}
