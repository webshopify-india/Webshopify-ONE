# Technology Stack

Status: Draft v1 (versions verified 2026-12-29; the deployment as built added 2026-12-30) · Owner: Founder (technical lead) · Last updated: 2026-12-30 · Evidence: `Docs/Research/Raw/A3-technology-platform.md`

Versions were read from package registries, release schedules and official documentation on 2026-12-29. Pins are for the first production code after G10 (April 2027) and are re-checked at that date; the reasoning is what matters.

## 1. Pins

| Layer | Choice and pin | Verified facts behind the pin | Watch |
| --- | --- | --- | --- |
| Language | **TypeScript 6.0.3** repository-wide | TypeScript 7.1.2 (native compiler) is current, but `@angular/compiler-cli` 22.3.4 requires `typescript >=6.0 <6.1`; 6.0.3 is the last 6.x | Move to 7.x when Angular supports it; TS 7 `tsc` may be used for non-Angular type checks |
| Runtime | **Node.js 26.x** (Active LTS since 2026-10-28, end of life 2029-04-30) | Node 24 in maintenance to 2028-04-30; Node 22 to 2027-04-30; one major a year from Node 27 | Electron 46 bundles Node 26 from January 2027 |
| Web framework | **Angular 22.3 → 22.4** (Active to June 2027, LTS to June 2028) | Twelve-month major cycle since v22; zoneless default; Signal Forms stable since 22.0; incremental hydration on by default with `provideClientHydration()`; `@angular/ssr` 22.3.2; Material/CDK 22.3.5 | v23 expected June 2027; plan one major upgrade a year |
| API | **NestJS 12.8.x on Fastify 5.12.x** | NestJS 12 (2026-08-27) ships ESM core, needs Node 20.19+/22.12+; `@nestjs/platform-fastify` 12.8.0 depends on Fastify 5.12.10; Fastify 6 is at rc.0 and not supported by the adapter | Do not pin Fastify 6 until Nest supports it |
| Database | **PostgreSQL 18.7** | PostgreSQL 19.0 released 2026-11-19 (six weeks old); 18 supported to 2030-11-14; 14 is end of life | Upgrade to 19 in 2027 once managed providers offer it |
| Cache and queues | **Valkey 9.2.x (BSD-3-Clause)** by default; Redis 8.12.x acceptable (tri-licensed RSALv2 / SSPLv1 / AGPLv3) | BullMQ 6 (2026-07-30) has pluggable backends including PostgreSQL, so a queue without Redis is possible | Decide Redis vs Valkey vs BullMQ-on-PostgreSQL in ADR-008 at M03 |
| Jobs | **BullMQ 6.9.x** (Redis backend; `ioredis` 6.2.0 explicit) | Job Schedulers replace repeatable jobs; `Connection` option replaced by `BackendFactory` | PostgreSQL backend maturity not assessed |
| ORM | **Prisma 7.10.x** with `@prisma/adapter-pg` (Rust-free client) **or Drizzle 0.45.x**; decision in ADR-007 at M03 | Prisma 8.0.1 shipped 2026-12-22 as a new API (contract files, `db.orm`, no `@prisma/client`, PostgreSQL-only GA); Prisma 7 support window after 8.0 not documented; Drizzle 1.0 is at rc.6 with migration changes still landing. Prisma `multiSchema` is GA (6.13); row-level security needs our own per-transaction `set_config` helper (Prisma's example extension is marked not for production) | Highest-risk pin; re-check at G10 |
| Desktop POS | **Electron 45.8.x**, moving to **46** within Q1 2027 (ADR-002 pending M01) | Electron 45.8.2: Chromium 156, Node 24.24.0; 46 stable ~2027-01-05 with Node 26; eight-week majors, latest three supported; `webContents.print` supports `silent` and `deviceName`; `getPrintersAsync()` | Budget a quarterly Electron update; Tauri 2.13.1 has no official printer plugin |
| Local database (POS) | **better-sqlite3 13.2.x** behind a repository interface | Bundles prebuilt `win32-x64` and `win32-arm64` Node-API binaries; `@electron/rebuild` and asar-unpack still recommended; `node:sqlite` is still Release Candidate in Node 26; sql.js is in-memory only | Revisit `node:sqlite` when it reaches Stable in the Node line Electron bundles |
| Reference-data sync | Own change-log pull (Offline-Sync-Architecture); **PowerSync** (Node SDK 1.4.1, service 1.32.4, Apache-2.0, self-hostable) evaluated in M01 as an accelerator for the pull side | ElectricSQL (Apache-2.0, now under Neon's organisation) is read-path for web and mobile; RxDB's production SQLite storage is a paid plugin; Replicache is in maintenance mode; WatermelonDB has no Electron adapter | Writes always go through our outbox and API, whatever the pull mechanism |
| Mobile | **Capacitor 9.2.x** (fallback 8.7.x) | Capacitor 9 (2026-11-30) needs Node 24+, Xcode 27, Android target SDK 37; CocoaPods repos read-only since 2026-12-02 (plugins moving to SPM) | Decide at M16 planning |
| Monorepo and packages | **Nx 24.2.x**, **pnpm 12.x** (`packageManager` pinned) | Nx 24 (2026-10-21) supports Angular 22.2+; pnpm 12 (2026-08-26) | Nx majors about twice a year |
| Testing | **Playwright 1.66.x**, **Vitest 5.1.x** | Vitest 5 requires Node 22+ and Vite 6.4+; Playwright releases monthly | Verify the Angular CLI's Vitest builder alignment at M05 |
| Realtime | **Socket.IO 4.8.x** | Stable, no 5.x | — |
| Observability | **OpenTelemetry JS 3.2.x** stable packages (`sdk-trace`, `sdk-metrics`, `sdk-logs`) with 0.303.x experimental (`sdk-node`, instrumentations, OTLP exporters) | 3.0 (2026-10-20) made the logs SDK stable, folded `api-logs` into `@opentelemetry/api`, removed `sdk-trace-node`, requires Node ≥ 22.15 | Evaluate NestJS 12's `@nestjs/observe` overlap |
| Edge and domains | **Cloudflare** zone (Free or Pro) + **Cloudflare for SaaS** pay-as-you-go | 100 custom hostnames included, $0.10 per additional (billing period not stated; assume monthly), 50,000 maximum; apex proxying, wildcard custom hostnames, custom certificates and CA selection are Enterprise-only; certificates valid 90 days and auto-renewed by Cloudflare-managed CAs (Let's Encrypt, Google Trust Services, SSL.com) | Customer domains on `www` or a subdomain; apex via the customer's DNS provider |
| Object storage | **Cloudflare R2** for public media (free egress) and/or **DigitalOcean Spaces BLR1** ($5 per month for 250 GiB and 1 TiB transfer) | R2 Standard rises to $0.0185 per GB-month for new accounts from 2027-01-01; Class A $4.50 and Class B $0.36 per million; free tier 10 GB | Backups to a second provider (Backblaze B2 from $6.95 per TB-month, no India region) |
| Email | **Postmark** Basic $15 per month for 10,000 (or **Amazon SES** $0.10 per 1,000 at volume; Resend free tier 3,000 per month) | All verified 2026-12-29 | — |
| Code signing (Windows) | **OV code-signing certificate from a CA** with a FIPS token or cloud HSM | Microsoft Artifact Signing (formerly Trusted Signing, $9.99 per month) Public Trust is **not available to organisations in India** (as of 2026-11-20); SSL.com EV lists $349 per year (1-year), token $379; DigiCert subscriptions $696 and $972 per year; Microsoft states EV no longer bypasses SmartScreen and reputation builds over weeks of clean installs | Plan a reputation-building period with pilot shops; keep one signing identity; Microsoft Store MSIX later avoids the first-run warning |

## 2. What changed from the December 2026 draft

| Draft | Now | Why |
| --- | --- | --- |
| "Prisma + targeted SQL" | Prisma 7 or Drizzle, decided in ADR-007 | Prisma 8 is a different ORM released a week before this plan; Prisma 7's support horizon is unknown |
| "Redis" | Valkey by default, Redis acceptable | Redis 8 is tri-licensed; Valkey is BSD and drop-in; BullMQ 6 can even run on PostgreSQL |
| "Electron + Angular; Tauri alternative" | Same, with evidence | Electron's print API is verified; Tauri has no official printer plugin and third-party benchmarks show idle memory near parity, so Tauri's advantage is installer size only. Our own measurement of 2026-12-31 on a Windows server agrees on size and found Tauri using more memory (ADR-002) |
| No code-signing plan | OV certificate budgeted; Microsoft's cloud signing excluded | Artifact Signing Public Trust is unavailable to Indian organisations |
| "TypeScript" (no version) | TypeScript 6.0.3 pin | Angular 22.3 blocks TypeScript 7 |
| "Angular SSR/SSG hybrid" | Angular 22 SSR with incremental hydration, default on | Verified behaviour |
| "OpenTelemetry" (no version) | OpenTelemetry 3.x generation | Logs SDK now stable; package names changed |

## 3. Infrastructure cost baseline (pilot scale, single India region)

Prices verified 2026-12-29, exclusive of 18% GST. E2E Networks' page implied about ₹96 per US dollar on that date; convert at the prevailing rate.

| Component | Option A: DigitalOcean BLR1 | Option B: Akamai Mumbai or Chennai | Option C: Vultr Mumbai | Option D: E2E Networks (INR) |
| --- | --- | --- | --- | --- |
| Application VM, 4 vCPU / 8 GB / 160 GB | $48.00 | $48.00 (shared) or $72.00 (dedicated) | $40.00 (regular) or $48.00 (high performance, 180 GB NVMe) | ₹3,422 (C3.8GB, 100 GB; add block storage) |
| Managed PostgreSQL, 4 vCPU / 8 GB | $122.10 | $126.00 (1 node) | Not verified | ₹6,570 (DBS.16GB, engine not named) |
| Object storage | Spaces $5.00 (250 GiB, 1 TiB transfer) | R2 (free egress) | R2 | R2 |
| Edge | Cloudflare Free or Pro; SaaS hostnames included to 100 | same | same | same |
| Email | Postmark $15 | same | same | same |
| **Indicative monthly total** | **≈ $190 + GST** | ≈ $194 + GST | ≈ $160 + GST (self-managed PostgreSQL) | ≈ ₹10,000 + GST (plus storage) |

Reference points for other clouds: AWS Mumbai has no 4 vCPU / 8 GiB general-purpose shape (c7i.xlarge $0.1785 per hour; m7g.xlarge 4 vCPU / 16 GiB $0.1166); RDS db.m7g.large (2 vCPU / 8 GiB) $0.240 per hour plus gp3 $0.131 per GB-month; Azure Central India D4ls_v5 $0.17 per hour, Flexible Server GP 4 vCore $0.502 per hour; Google Cloud Mumbai prices could not be verified; Hetzner has no India region; Hostinger India KVM 4 ₹1,099 per month on a 24-month prepaid promotion (unmanaged, renews at ₹2,399).

Decision: OD-008: pilot on the company server; before the first paying shop, DigitalOcean Bangalore in a smaller size than Option A ($61.65 a month, 2026-12-30). Earlier recommendation: Option A or B for staging and production in R1 (managed PostgreSQL with point-in-time recovery outweighs the saving of self-management), with Option C or D re-evaluated at GA for cost.

## 4. Per-tenant variable costs that pricing must cover

| Item | Verified cost | Who pays |
| --- | --- | --- |
| Custom hostname beyond the first 100 | $0.10 (assume per month) | Platform |
| WhatsApp utility message (order, invoice, booking) | ₹0.115 + GST; 1,000 free service messages per number per month | Platform or merchant wallet (R4) |
| WhatsApp marketing message | ₹0.8631 + GST (BSP rates ₹0.96–1.09) | Merchant wallet (R4) |
| SMS (OTP, bill link) | ₹0.11–0.25 + GST; DLT registration ₹5,900 per operator for the platform | Platform |
| Payment gateway | About 2% + 18% GST on the fee (UPI-specific products from 0% to 0.99%) | Merchant (deducted from settlement) |
| Storage per tenant (images, PDFs) | Fractions of a rupee per month at R2 or Spaces rates | Platform |
| Compute and database per tenant | Shared; measured during the beta (M11) | Platform |

These inputs feed the support-cost and margin model in `Docs/Business/Pricing-Strategy.md` (G04).

## 5. Maintenance cadence implied by the pins

| Component | Cadence | Work |
| --- | --- | --- |
| Electron | Every 8 weeks a major; support ~6 months | Quarterly POS runtime update with device regression tests |
| Angular, Nx | Yearly major (Angular), twice-yearly (Nx) | One planned upgrade sprint a year plus Nx migrations |
| Node.js | Yearly major in April, LTS in October | Move in the October after LTS |
| PostgreSQL | Yearly major | In-place upgrade once the managed provider offers the new major |
| Dependencies | Weekly automated update pull requests; monthly review | Security fixes within 7 days |

## 6. Open items for M03

1. ADR-007 ORM: Prisma 7 versus Drizzle, judged on RLS helper ergonomics, migration tooling and the Electron-side reuse of types.
2. ADR-008 Cache and queue backend: Valkey, Redis or BullMQ on PostgreSQL for the smallest deployment.
3. Confirm the Cloudflare for SaaS hostname billing period on the first invoice.
4. Choose the code-signing CA and token or HSM route; start the purchase early (validation takes days).
5. Decide whether PowerSync replaces the home-grown pull side after the M01 spike.

## 7. The deployment as built (2026-12-30, ADR-013)

What runs in the tile on the company's server. Versions were read from the built images on 2026-12-30 (`TEST_LOG.md`, WSO-030).

| Piece | Image or package | Version in the image |
| --- | --- | --- |
| Gateway | `nginx:1.28-alpine` with the tile's configuration | NGINX 1.28.3 |
| Web server and API | `node:22-bookworm-slim` | Node.js 22.24.0 |
| Database | `postgres:18.7-alpine` | PostgreSQL 18.7 |
| Backup service | `postgres:18.7-alpine` with Node.js and OpenSSL added | `pg_dump` 18.7, Node.js 26.15.1, OpenSSL 3.5.10 |
| Tunnel | The `cloudflared` container of the main website; not part of this tile | — |
| Fonts served by the site | `@fontsource/barlow` 6.0.1, `@fontsource-variable/inter` 6.0.1, `@fontsource-variable/noto-sans-tamil` 6.0.0, `@fontsource/jetbrains-mono` 6.0.1 | — |

Valkey (pinned in §1) is not in the tile yet: no code uses it. The infrastructure cost baseline in §3 describes rented machines; on the company's server the product adds no hosting cost (OD-008).

