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
