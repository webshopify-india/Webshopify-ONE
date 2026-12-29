import type { Lang } from '@webshopify-one/i18n';

/** The product's public origin (OD-022, ADR-011). Canonical and alternate links must be absolute, so they use it. */
export const SITE_ORIGIN = 'https://one.webshopify.in';
export const SITE_NAME = 'Webshopify One';

export type PublicPage = 'home' | 'pricing';

/** One address per language for public pages: English at the root, Tamil under /ta. */
export function publicPath(page: PublicPage, lang: Lang): string {
  const tail = page === 'home' ? '' : '/pricing';
  return lang === 'ta' ? `/ta${tail}` : tail || '/';
}
