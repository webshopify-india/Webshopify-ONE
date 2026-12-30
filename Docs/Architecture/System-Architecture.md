# System Architecture

Status: Draft v0 for M03 review (G07) · Owner: Founder (technical lead) · Last updated: 2026-12-30

## 1. Purpose and scope

This document describes how Webshopify One is built so that one platform can serve a one-counter grocery shop today and a multi-branch supermarket, a restaurant or a lodge later, without rewrites. It covers the cloud platform, the Windows POS, tenant websites and the mobile experience. The end-to-end map, with the entry site at `one.webshopify.in`, account creation, the life of an account and what is built today, is `System-Design.md`. Detailed designs: `Multi-Tenant-Architecture.md`, `Offline-Sync-Architecture.md`, `Database-Design.md`, `Custom-Domain-Architecture.md`, `Security-Architecture.md`, `Technology-Stack.md`. Decisions: `Decisions/`.

## 2. Architectural drivers

| Driver | Consequence |
| --- | --- |
| Billing must work with no internet for days | The POS is a full local application with its own database; the cloud is a sync target, not a dependency |
| Thousands of small tenants, few large ones | Shared database with row-level isolation; a path to dedicated databases for large tenants |
| One product, several business types | Modular monolith with domain modules; editions are configuration, not forks |
| Small team | One language (TypeScript), one framework family, one deployment unit; no microservices until a module proves it needs them |
| GST and privacy law change | Tax rules and compliance texts are versioned configuration with effective dates |
| Tamil and English equally | Localisation in every layer, including receipts, websites and SMS |
| Price point under ₹1,000 per month | Infrastructure cost per tenant must stay in the low rupees; automation over manual onboarding |

## 3. System context

```mermaid
flowchart LR
  subgraph Users
    Owner[Owner / Manager]
    Cashier[Cashier]
    Accountant[Accountant]
    Staff[Staff]
    Shopper[Shopper / Guest]
    Partner[Onboarding partner]
    Visitor[Visitor to one.webshopify.in]
  end
  subgraph W1[Webshopify One]
    Cloud[(Cloud platform)]
    POS[Windows POS terminal]
    Sites[Tenant websites and stores]
    PWA[Owner dashboard PWA]
  end
  subgraph External
    PG[Payment gateway]
    CF[Cloudflare DNS, WAF, SaaS hostnames]
    Msg[SMS / WhatsApp / email providers]
    GSP[GST e-invoice GSP later]
    Agg[Food aggregators, OTAs later]
  end
  Cashier --> POS
  Owner --> PWA
  Owner --> Cloud
  Accountant --> Cloud
  Staff --> Cloud
  Shopper --> Sites
  Partner --> Cloud
  Visitor --> Cloud
  POS <--> Cloud
  Sites --> Cloud
  PWA --> Cloud
  Cloud <--> PG
  Cloud <--> Msg
  Cloud <--> GSP
  Cloud <--> Agg
  CF --> Sites
  CF --> Cloud
```

## 4. Containers

| Container | Technology (see Technology-Stack) | Responsibility |
| --- | --- | --- |
| `api` | NestJS on Fastify, TypeScript | All business logic; REST API `/api/v1`; sync endpoints; webhooks; background job producers |
| `worker` | Same codebase, BullMQ consumers | Jobs: sync post-processing, report materialisation, notifications, website publish, backups verification |
| `admin-web` | Angular; public pages prerendered, the application rendered in the browser; installable as the owner PWA | The product's origin `one.webshopify.in` (OD-022, ADR-011): entry site in Tamil and English, account creation (5-day demo or paid plan) and sign-in, then business administration under `/app`: inventory, purchases, customers, reports, settings |
| `sites-web` | Angular SSR, tenant-aware | Public tenant websites and online stores; resolves hostname to site; cached rendering |
| `pos-desktop` | Angular inside Electron or Tauri (ADR-002), SQLite | Offline billing terminal, printing, devices, local sync agent |
| `gateway` | NGINX | TLS termination from Cloudflare; on `one.webshopify.in` routes `/api/v1` to `api` and everything else to `admin-web`; routes customer hosts to `sites-web`; static assets |
| `postgres` | PostgreSQL | System of record for all tenants; RLS policies |
| `redis` | Redis or Valkey | Cache (hostname to site, sessions), rate limits, BullMQ queues |
| `object-storage` | S3-compatible | Media, receipts PDF, exports, backups |
| `observability` | OpenTelemetry collector, metrics, logs, traces, error tracking | Operations |

```mermaid
flowchart TB
  CF[Cloudflare: DNS, WAF, CDN, Cloudflare for SaaS]
  CF --> GW[gateway NGINX]
  GW --> API[api NestJS]
  GW --> ADMIN[admin-web Angular SSR]
  GW --> SITES[sites-web Angular SSR]
  API --> PG[(PostgreSQL + RLS)]
  API --> REDIS[(Redis/Valkey)]
  API --> S3[(Object storage)]
  WORKER[worker BullMQ] --> PG
  WORKER --> REDIS
  WORKER --> S3
  WORKER --> EXT[SMS / WhatsApp / email / gateway / GSP]
  POS[pos-desktop Angular + SQLite] -- HTTPS sync --> GW
  ADMIN --> API
  SITES --> API
```

## 5. Domain modules (modular monolith)

Each module owns its tables (a PostgreSQL schema), its API routes, its jobs and its events. Modules call each other only through their public service interfaces or domain events; direct table access across modules is forbidden and enforced by Nx module boundary rules.

| Module | Owns | Publishes events such as |
| --- | --- | --- |
| `core` | Organisations, branches, terminals, users, memberships, roles, entitlements, settings, audit log, localisation; the platform's own plans, prices, subscriptions and payment intents (ADR-012) | `OrganisationCreated`, `TerminalRegistered`, `EntitlementChanged` |
| `catalog` | Products, variants, units, barcodes, categories, price lists, tax rates and HSN mapping | `ProductChanged`, `PriceChanged`, `TaxRuleChanged` |
| `inventory` | Stock ledger, snapshots, batches, locations, counts, transfers, labels | `StockMoved`, `LowStock` |
| `sales` | Bills (invoices, bills of supply, credit notes), bill lines, payments at counter, shifts, holds, invoice series | `BillCreated`, `BillVoided`, `ShiftClosed`, `PaymentRecorded` |
| `purchase` | Suppliers, purchase bills, goods receipts, returns, supplier ledger | `GoodsReceived`, `PurchaseBillPosted` |
| `ledger` | Chart of accounts (light), journal entries derived from documents, expenses, cash and bank, GST report tables, exports | `JournalPosted`, `GstPeriodClosed` |
| `crm` | Customers, kadan ledger, statements, reminders, later loyalty and segments | `CustomerCreated`, `KadanEntryPosted` |
| `sites` | Sites, pages, blocks, media, templates, domains and hostname status, SEO | `SitePublished`, `DomainActivated` |
| `store` | Online catalogue projection, carts, online orders, delivery and pickup, availability rules | `OnlineOrderPlaced`, `OrderFulfilled` |
| `payments` | Gateway payments, dynamic QR requests, webhooks, settlements and reconciliation | `PaymentVerified`, `PaymentFailed` |
| `sync` | Device sessions, change log, inbox of applied idempotency keys, conflict records | `SyncBatchApplied` |
| `notifications` | SMS, WhatsApp, email adapters, templates in Tamil and English, consent checks | `MessageSent` |
| `resto` (R2) | Tables, orders, KOT, KDS, recipes, QR menu | `KotPrinted`, `OrderServed` |
| `hotel` (R3) | Rooms, rates, reservations, folios, housekeeping, guest records | `GuestCheckedIn` |
| `people` (R3) | Employees, attendance, leave, payroll | `PayslipGenerated` |
| `marketing` (R4) | Campaigns, offers, loyalty rules | `CampaignSent` |
| `analytics` | Materialised dashboards and reports per tenant | — |
| `integrations` (R2+) | Aggregators, OTAs, GSP, Google listings | — |
| `ai` (R4) | Provider-independent gateway, tenant-scoped retrieval | — |

Events are written to an outbox table in the same transaction as the change and relayed to BullMQ by the worker, so consumers never see an event for an uncommitted change. Extraction of a module into a separate service later is a deployment change, not a rewrite, because the module already communicates through interfaces and events.

## 6. Applications and user journeys

| Journey | Path through the system |
| --- | --- |
| Visitor starts a 5-day demo | Entry page on `admin-web` → one-time code through `api` → business setup → `core` creates the organisation with a demo subscription and its limits → the dashboard shows the days left (`System-Design.md` §4) |
| Owner moves to a paid plan | Plan page → `api` creates a payment intent → the gateway's page → signed confirmation → `core` activates the plan in one transaction (`System-Design.md` §6; real payments wait for OD-007 and OD-009) |
| Cashier bills offline | `pos-desktop` reads local catalogue, writes bill and outbox in one SQLite transaction, prints; sync agent pushes when online; `sync` applies idempotently; `sales`, `inventory`, `crm`, `ledger` react to `BillCreated` |
| Owner checks today's sales on the phone | `admin-web` PWA calls `api`; `analytics` serves a materialised tenant dashboard refreshed by the worker |
| Shopper orders online | `sites-web` renders the store from the `store` projection; order placed through `api`; `payments` verifies by webhook; `inventory` reserves; POS shows the order after sync |
| Owner connects a domain | `sites` creates a Cloudflare custom hostname; status polled by the worker; `sites-web` serves the hostname once active |
| Accountant exports GST | `ledger` builds GSTR-1 tables from immutable bill snapshots; export to Excel and JSON |

## 7. Cross-cutting concerns

| Concern | Approach |
| --- | --- |
| Localisation | ICU message files per language; server-side rendering selects by tenant default and user preference; receipts and messages templated per language; Tamil-capable fonts embedded for PDF and raster printing |
| Configuration with effective dates | Tax rates, HSN mappings, compliance texts and plan entitlements carry `effective_from`; resolution by document date |
| Audit | Append-only audit log for writes affecting money, stock, prices, users and settings, with actor, device and reason |
| Observability | OpenTelemetry traces and metrics from `api`, `worker`, `sites-web`; structured JSON logs with `org_id`; error tracking; uptime checks; POS sends anonymised health pings and on-demand log bundles |
| Feature flags | Per-tenant flags for gradual rollout (alpha, beta features) |
| Background jobs | BullMQ with per-tenant fairness and retry policies; idempotent job handlers |
| Search | PostgreSQL full-text search with Tamil and English tokenisation for products and customers; a dedicated search engine only if measured need arises |
| Files | S3-compatible storage with signed URLs; image variants generated by the worker |
| API | REST `/api/v1`, OpenAPI generated from code, cursor pagination, idempotency keys on all POST that create documents |

## 8. Deployment

| Environment | Purpose | Shape |
| --- | --- | --- |
| Local | Developer machines | Docker Compose: postgres, redis, object storage emulator, api, worker, web apps in dev mode |
| Pilot production (since 2026-12-30) | Development, demonstrations and pilots | The company's own server (6DAiNAS-OS) running the Compose stack as one tile behind the main website's Cloudflare Tunnel (OD-008, ADR-013): gateway, web, api, PostgreSQL, a one-time migration step and a backup service. One machine: the availability and recovery targets in §9 are not met there |
| Staging | Pre-release verification, pilot previews | The same tile with its own settings, secrets, database and backup folder, on the same server; or one VM in an India region when production moves |
| Production (R1, general availability) | Paying shops | Decided again before general availability (ADR-013). The shape planned here stands: two VMs in an India region: application (gateway, api ×2, worker, web apps, redis) and database (PostgreSQL with WAL archiving to object storage), or a managed PostgreSQL if the provider offers it in-region; Cloudflare in front; daily tested backups |
| Production (scale) | After R1 proves load | Horizontal scale of `api`, `worker` and `sites-web` behind the gateway; read replica for reports; container orchestration introduced only when operations require it |

Hosts: the product is served at `one.webshopify.in` (OD-022); staging uses a separate host and answers search engines with `X-Robots-Tag: noindex`; customer websites use their own zone (OD-011).

Images are tagged with the CalVer build version and the commit. On the company's server they are built there by `node scripts/deploy/release.mjs`; CI builds the same images on every change and checks the running tile. When production moves to rented machines, images are built once in CI and promoted from staging without rebuild. Secrets live in a settings file on the server that only its owner can read (later the provider's secret store), never in images or the repository.

## 9. Quality attributes and targets

| Attribute | R1 target | Measured by |
| --- | --- | --- |
| POS billing latency | Barcode lookup p95 ≤ 100 ms; add item p95 ≤ 150 ms; bill save p95 ≤ 500 ms on the reference low-end PC | `Technology-Benchmark-Plan.md` B2 to B4 |
| POS offline endurance | 7 days without connectivity, no lost or duplicate bills | B8, B9, B10 |
| Cloud API latency | p95 ≤ 300 ms for common operations at pilot load | Load test in M11 |
| Tenant website | Lighthouse performance and SEO ≥ 90 on template pages, mobile | M08 exit |
| Availability (cloud) | 99.5 percent monthly in R1; POS unaffected by cloud outages for billing | Uptime monitoring |
| Recovery | RPO 15 minutes (WAL archiving), RTO 4 hours in R1 | Restore drills in M05 and M11 |
| Security | No cross-tenant access in isolation tests; OWASP ASVS level 2 controls for R1 | Isolation suite, pen test in M11 |
| Accessibility | WCAG 2.1 AA for admin and websites; keyboard-only POS operation | Automated and manual checks |

## 10. Open questions for M03

1. Managed PostgreSQL versus self-hosted on the chosen provider (OD-008), weighed against backup and PITR requirements.
2. Redis versus Valkey given licensing (see Technology-Stack).
3. Local SQLite encryption on the POS: performance cost on low-end PCs (ADR in M03 after the M01 measurements).
4. Tenant website rendering: full SSR per request with CDN caching versus static publish on change; decide after M01 measurements of Angular SSR cold paths.
5. Multi-counter LAN coordination design (R1.1) must be sketched in M03 so R1 data structures do not block it.
6. The domain for customer websites (OD-011), now that `one.webshopify.in` is the product's own origin and cannot host them.
