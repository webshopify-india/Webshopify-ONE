# ADR-005 — Customer websites on platform subdomains and custom domains through Cloudflare for SaaS

Status: Proposed (approve at M03) · Date: 2026-12-29 · Deciders: Founder

## Context

Every subscriber gets a website at signup and may connect a domain they own, with HTTPS, without separate hosting. Certificate issuance, DNS verification and routing for domains the platform does not own must be automatic and cheap.

## Decision

- Platform subdomains under a wildcard on a platform zone; a **dedicated tenant-sites zone** is recommended so the first-level wildcard is covered by Universal SSL and tenant sites are separated from the corporate domain (final choice OD-011).
- Custom domains through **Cloudflare for SaaS custom hostnames** with ownership verification and automatic certificates. Pricing verified 2026-12-29: 100 custom hostnames included, $0.10 per additional hostname per month.
- `www` is the canonical custom hostname in R1; apex domains are handled by the customer's DNS provider redirect or by moving DNS to Cloudflare, because apex proxying for SaaS hostnames is an Enterprise feature (verification recorded in the research log).
- Tenant-aware SSR application (`sites-web`) resolves hostnames to sites with a cache; origin accepts only Cloudflare traffic.

## Alternatives

- Self-managed ACME certificates per hostname on the origin: workable but adds certificate storage, renewal and rate-limit handling; the edge also provides WAF and caching.
- Requiring customers to move DNS to Cloudflare: lowers friction for apex handling but many customers cannot or will not; offered as an option, not a requirement.

## Consequences

- One hostname per organisation by default; additional hostnames are an add-on.
- The domain-connect guide must be excellent in Tamil and English; M08 exit requires a shop owner to complete it in under ten minutes with the guide.
- Email hosting is explicitly out of scope; MX records are untouched.
