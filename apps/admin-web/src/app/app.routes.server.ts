import { RenderMode, ServerRoute } from '@angular/ssr';

/** Sent with every page that is not public, so it is kept out of search results even before any script runs. */
const NOT_FOR_SEARCH = { 'X-Robots-Tag': 'noindex, nofollow' };

/**
 * Public pages are prerendered, one file per language address, so a visitor
 * and a search engine get complete HTML without waiting for JavaScript
 * (ADR-011). The application and its way in render in the browser, so the
 * session cookie is never forwarded to a server renderer. Any other address
 * is answered with HTTP 404.
 */
export const serverRoutes: ServerRoute[] = [
  { path: '', renderMode: RenderMode.Prerender },
  { path: 'ta', renderMode: RenderMode.Prerender },
  { path: 'pricing', renderMode: RenderMode.Prerender },
  { path: 'ta/pricing', renderMode: RenderMode.Prerender },
  { path: 'start', renderMode: RenderMode.Client, headers: NOT_FOR_SEARCH },
  { path: 'sign-in', renderMode: RenderMode.Client, headers: NOT_FOR_SEARCH },
  { path: 'b', renderMode: RenderMode.Client, headers: NOT_FOR_SEARCH },
  { path: 'setup', renderMode: RenderMode.Client, headers: NOT_FOR_SEARCH },
  { path: 'app', renderMode: RenderMode.Client, headers: NOT_FOR_SEARCH },
  { path: 'app/**', renderMode: RenderMode.Client, headers: NOT_FOR_SEARCH },
  { path: '**', renderMode: RenderMode.Client, status: 404, headers: NOT_FOR_SEARCH },
];
