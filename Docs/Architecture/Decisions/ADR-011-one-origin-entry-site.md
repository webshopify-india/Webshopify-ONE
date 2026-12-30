# ADR-011 — One origin for the product: entry site, sign-in, application and API at one.webshopify.in

Status: Accepted (OD-022, 2026-12-30); reviewed at G07 and when hosting is chosen (OD-008) · Date: 2026-12-30 · Deciders: Founder

## Context

The owner decided on 2026-12-30 (OD-022) that `one.webshopify.in` is the product's home: the introduction and branding site, sign-in and everything after it start there. Until now the documents named no host for the product itself; `*.one.webshopify.in` appeared only as an illustration for customer websites (OD-011).

Facts this decision rests on:

- Cloudflare Universal SSL covers the apex and first-level subdomains of a zone only (RC-059). `one.webshopify.in` is a first-level name on the corporate zone and is covered at no extra cost. Names one level deeper, such as `app.one.webshopify.in`, are not.
- The application is an Angular app with server rendering (`apps/admin-web`); the API lives under `/api/v1` (`apps/api`); a signed-in person is recognised by a session cookie.
- Customer websites carry content written by customers. Content like that must not share a host, or a parent host, with the application's session.

## Options

| # | Option | Assessment |
| --- | --- | --- |
| 1 | **One origin.** Public pages, sign-in, the application and the API all on `one.webshopify.in`, separated by path | Matches the owner's direction; first-party cookie, no cross-origin calls, one certificate, one deployment; a marketing change ships with the application |
| 2 | Split hosts below it: `app.one.webshopify.in`, `api.one.webshopify.in` | Second-level names need a paid certificate (RC-059), cross-origin requests and wider cookies; no benefit at this size |
| 3 | Marketing on the corporate site, application on `one.webshopify.in` | Splits the first impression from the product and the two languages across two code bases and two release cycles |

## Decision

Option 1. `one.webshopify.in` is the single origin of the product.

| Path | What it serves | Rendering | Indexed |
| --- | --- | --- | --- |
| `/` and `/ta` | Introduction in English and in Tamil | Prerendered at build | Yes, with canonical and `hreflang` links between the two |
| `/pricing` and `/ta/pricing` | Plans; prices only when approved (OD-007) | Prerendered shell, plans loaded from the API | Yes |
| `/start` | Account creation: 5-day demo or paid plan (OD-023) | In the browser | No |
| `/sign-in`, `/setup` | Sign-in by one-time code; business setup | In the browser | No |
| `/app/…` | The application: dashboard, counters, people, products, stock, subscription and what follows | In the browser | No |
| `/api/v1/…` | The API, also used by the billing counter and later the phone apps | — | No |

Rules that follow:

1. **One URL per language for public pages.** English at `/`, Tamil at `/ta`; a visible link switches. A first visit from a Tamil browser, or with Tamil chosen earlier on the device, is taken to `/ta`. Inside the application the language is a preference, not a path (WSO-022).
2. **The session cookie belongs to this host only.** It is host-only, `HttpOnly`, `SameSite=Lax` and `Secure`; in production its name carries the `__Host-` prefix, which makes browsers refuse any copy set with a `Domain` attribute, so no other site under `webshopify.in` can plant or read it.
3. **Same origin for the API.** The browser calls `/api/v1` on the host it is on: no cross-origin rules to maintain. The billing counter and phone apps call the same base with their own tokens.
4. **Customer websites never live under this host.** They stay on their own hosts (ADR-005); OD-011 still chooses the domain, with the dedicated zone recommended.
5. **The gateway routes by host, then by path**: `/api/v1` to `api`, everything else on this host to `admin-web`, customer hosts to `sites-web`.
6. **Only production is indexed.** Staging runs on another host and answers with `X-Robots-Tag: noindex`.

## Consequences

- `apps/admin-web` now also carries the public pages. It keeps its project name; the public pages are separate lazy routes so they do not weigh on the application bundle.
- The application's addresses move under `/app` (for example `/app/stock`).
- The corporate website (`www.webshopify.in`, a separate repository) links to the product's home; nothing else changes there.
- Launch needs, outside this decision: the DNS record and hosting (OD-008), the SMS sender for sign-in codes, legal texts (OD-026), a share image approved for the brand, and the opening date for public sign-up (OD-025).

## Implementation notes (WSO-028, 2026-12-30)

Details settled while building. They refine the decision and do not change it.

1. **Public pages are prerendered**, one file per language address (`/`, `/ta`, `/pricing`, `/ta/pricing`). Each carries its title, description, canonical address, the `hreflang` pair with `x-default` on the English address, and Open Graph tags; the home page also describes the site as `WebSite` structured data. Paid plans on the plans page are read from the API after the page loads, so no price is ever baked into a file.
2. **Language.** An address that names a language always shows it. The root address follows the device: a language chosen earlier on the device, otherwise the browser's languages. A language is remembered only when a language control is used, never because a page was opened. This runs in the browser today (ISS-025); the gateway takes it over when hosting exists.
3. **Everything that is not public is kept out of search results three ways**: the response header `X-Robots-Tag: noindex, nofollow`, the same instruction in the page, and `robots.txt` for `/app`, `/setup` and `/api`.
4. **An address that does not exist is answered with HTTP 404** and a page that says so in the visitor's language. Old application addresses such as `/stock` are not redirected: nothing was released under them.
5. **The web server answers only for host names it knows** (ISS-022). `one.webshopify.in` is built in; any other name is listed in `NG_ALLOWED_HOSTS`. The gateway passes the `Host` header through unchanged and forwards no proxy headers the web server needs to trust.
6. **Page titles and the keyboard.** A route names a dictionary key as its title; pages behind sign-in get that title in the language on screen. Public pages and the application frame begin with a skip link whose address is the page's own, so it works before scripts load.
7. **Size, measured on the production build**: the home page is 33 kB of HTML (6 kB compressed); the script for the first load is 359 kB (108 kB compressed), shared with the application. Splitting the public pages' script from the application's is possible later and is not needed for the pages to be read: they are complete without it.

## Implementation notes (WSO-030 and WSO-031, 2026-12-30)

The gateway now exists (ADR-013) and the entry site follows the main website's look (OD-027). These notes replace notes 2 and 5 above where they differ.

1. **Language is decided by the gateway.** For `/` and `/pricing` the gateway answers before any page is sent: the choice made on this device, otherwise Tamil if the browser lists it, otherwise English. The device's choice is kept in the browser as before and also as the cookie `wso_lang`, which holds only `ta` or `en`, lasts a year, belongs to this host alone and is sent over HTTPS only. A page that names a language still always shows that language. ISS-025 is closed.
2. **Host names.** The gateway answers for the public host name and presents that name to the web server, whatever the request used (the loopback names are for checks on the server). `NG_ALLOWED_HOSTS` is needed only where the web server is reached without the gateway.
3. **One address per page.** An address with a trailing slash is redirected to the one without.
4. **Fonts are the site's own.** Inter, Noto Sans Tamil, JetBrains Mono and Barlow are served from the product (the `@fontsource` packages), cut by script so a page downloads only the ranges it shows. No request leaves the site for a font, and the content policy says `font-src 'self'`.
5. **Look.** The public pages, sign-in and shop set-up use the Webshopify India identity of `www.webshopify.in`: dark surfaces, the mint accent, Barlow, pill-shaped controls and monospace labels, applied inside `.entry` by re-pointing the product's own design tokens. The application under `/app` keeps the product design system. Tamil labels are not upper-cased or letter-spaced, and Tamil headings are a step smaller with taller lines.
6. **Pictures.** The hero shows a real screen of the product with sample data, made from the browser suite's own screenshot (`scripts/design/entry-screens.mjs`). The picture shown when a link is shared is drawn from the dictionary's words, one per language (`scripts/design/share-image.mjs`).
7. **Size, measured on the production build**: the home page is 31 kB of HTML (9 kB compressed) and 37 kB in Tamil; the stylesheet is 36 kB (9 kB compressed); the script for the first load is 363 kB, shared with the application; the hero picture is 48 kB (57 kB in Tamil).

