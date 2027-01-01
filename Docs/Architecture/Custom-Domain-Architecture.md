# Custom Domain Architecture

Status: Draft v0 for M03 review · Owner: Founder (technical lead) · Last updated: 2026-12-30 · Decision: ADR-005

> Built so far (WSO-073, ADR-049): a one-page website for each shop under `<slug>.<zone>`, answered by the engine through the gateway, without Redis, edge caching by tag or custom domains. The zone itself is still to be chosen (OD-011); below is the plan.

## 1. What the customer gets

Every organisation gets a website on a platform subdomain the moment it signs up, and can connect a domain it owns, with HTTPS, without touching hosting. The customer keeps ownership and control of the domain; cancelling the subscription never locks the domain.

## 2. Platform subdomains

Two options for the platform zone; decision is OD-011:

| Option | Example | Certificate | Notes |
| --- | --- | --- | --- |
| A. Dedicated zone for tenant sites (recommended) | `murugan-stores.<tenantzone>.in` | Universal SSL covers first-level wildcard `*.<tenantzone>.in` at no extra cost | Separates tenant sites from the corporate site's cookies, reputation and SEO; cleaner rate-limiting; one more domain to own |
| B. Second-level under the corporate domain | `murugan-stores.one.webshopify.in` | A second-level wildcard (`*.one.webshopify.in`) needs Cloudflare Advanced Certificate Manager or per-hostname certificates | Reuses the brand domain; mixes tenant content under the corporate zone. Since OD-022 this host is the application's own origin, so customer content below it would share a parent host with the session: not recommended |

Since 2026-12-30 `one.webshopify.in` serves the product itself: entry site, sign-in, application and API (OD-022, ADR-011). Customer websites never live under it.

Verification of the certificate coverage statements is recorded in `Docs/Research/Research-Verification-Log.md`. Either option routes `*.<zone>` to the platform origin through Cloudflare; `sites-web` resolves the slug to the site.

Slug rules: lower-case letters, digits and hyphens, 3 to 40 characters, reserved words blocked (`www`, `api`, `admin`, `mail`, brand names), unique across the platform, changeable once with a permanent redirect.

## 3. Custom domains with Cloudflare for SaaS

Cloudflare for SaaS lets the platform issue certificates and route traffic for hostnames the platform does not own. Pricing verified on 2026-12-29: 100 custom hostnames included on Free, Pro and Business plans and $0.10 per additional hostname per month (source in the verification log). At one hostname per paying tenant this is a negligible cost.

### Connection flow

```mermaid
sequenceDiagram
  participant O as Owner (admin app)
  participant A as api (sites module)
  participant CF as Cloudflare for SaaS API
  participant R as Owner's DNS provider
  participant W as worker
  O->>A: Add domain www.muruganstores.in
  A->>CF: Create custom hostname (ssl method: txt or http, min TLS 1.2)
  CF-->>A: Ownership TXT record + SSL validation details
  A-->>O: Show two records to add: CNAME www → <cname target>, TXT _cf-custom-hostname
  O->>R: Adds records (guided, Tamil/English, registrar-specific screenshots)
  W->>CF: Poll hostname status every minute (ownership, SSL)
  CF-->>W: active
  W->>A: Mark domain active, set as primary if chosen
  A-->>O: Domain live; platform subdomain now redirects (301) to the custom domain
```

- **CNAME target**: a stable platform hostname (the fallback origin or a dedicated CNAME target) that the customer points `www` at.
- **Apex domains** (`muruganstores.in` without `www`): a CNAME cannot sit at the apex under DNS rules. Cloudflare's plans table (verified 2026-12-29) lists apex proxying and BYOIP as an Enterprise paid add-on and "No" on Free, Pro and Business, so R1 makes `www` the canonical hostname and handles the apex by one of: the customer's DNS provider's redirect or ALIAS/ANAME feature, or moving the customer's DNS to a free Cloudflare account where CNAME flattening makes the apex work (Orange-to-Orange applies when the customer's zone is on another Cloudflare account). The guide explains both in plain language.
- **Wildcards**: wildcard custom hostnames are Enterprise-only; not offered to customers.
- **Certificates**: issued by Cloudflare-managed CAs (Let's Encrypt, Google Trust Services, SSL.com), valid 90 days, renewable from 30 days before expiry, validated by HTTP once the CNAME points at the platform, or by TXT or delegated DCV for zero-downtime cut-over; custom certificates and CA selection are Enterprise-only.
- **Ownership verification** prevents a third party from attaching someone else's domain. A hostname cannot be claimed by two organisations.
- **Status visibility**: the admin app shows each step (records found, ownership verified, certificate issued, live) and retries automatically; typical activation is minutes after records propagate.

## 4. Request routing

```
Visitor → Cloudflare edge (custom hostname or platform wildcard)
       → origin: gateway (NGINX) with Host header preserved
       → sites-web: hostname → site lookup (Redis cache, PostgreSQL fallback)
       → render page (SSR) or serve cached HTML
```

- The origin accepts traffic only from Cloudflare IP ranges and validates the origin pull certificate.
- Hostname-to-site lookups are cached in Redis and invalidated by `DomainActivated`, `DomainRemoved` and `SitePublished` events.
- Unknown or inactive hostnames receive a neutral 404 page without tenant information.

## 5. Caching and performance

- Static assets are fingerprinted and cached at the edge for a year.
- HTML is cached at the edge with a short TTL and purged by tag on publish; dynamic store pages (cart, checkout, account) bypass cache.
- Image variants are produced once by the worker and served from object storage behind the CDN.
- Target: Lighthouse performance and SEO ≥ 90 on template pages on mobile (M08 exit).

## 6. SEO behaviour

- When a custom domain becomes primary, the platform subdomain returns 301 redirects to it; canonical tags, sitemap and structured data use the primary hostname.
- Each site has its own `robots.txt` and `sitemap.xml`; staging and unpublished sites are `noindex`.
- Organisation, LocalBusiness, Product and BreadcrumbList structured data where accurate; nothing misleading.

## 7. Security

- TLS 1.2 minimum, HSTS on active custom hostnames after the owner confirms.
- Per-site Content Security Policy; no third-party scripts unless the owner enables a specific integration.
- Rate limiting and WAF rules at the edge; form endpoints protected against spam with a privacy-friendly challenge.
- Domain removal detaches the custom hostname immediately; certificates are not reused.

## 8. Email

Webshopify One does not host mailboxes. Connecting a domain does not change the customer's MX records; the guide says so explicitly. Transactional email from the platform is sent from a platform domain with SPF, DKIM and DMARC.

## 9. Costs per tenant (R1 estimate, to confirm in M03)

| Item | Cost |
| --- | --- |
| Custom hostname beyond the first 100 | $0.10 per month |
| Edge bandwidth | Included in the Cloudflare plan chosen (OD-008 budget) |
| Origin compute | Shared `sites-web` instances; rendering cost dominated by cache misses |
| Domain registration | Paid by the customer to a registrar; optional resale later (OD) |

## 10. Open items for M03

1. Choose option A or B for the platform zone (OD-011) and register the zone if A.
2. Decide whether to offer domain purchase through a registrar API as an add-on.
3. Decide SSR-per-request with edge caching versus static publish on change, after M01 measurements.
