# Development Plan

Status: Draft for G10 · Owner: Founder (technical lead) · Last updated: 2026-12-30

This plan describes how Webshopify One is engineered. Production development was authorised early on 2026-12-29 (OD-019), so it is in force now: the founder works alone until the developers join (OD-006), and the P0 checkpoints (G01–G09) continue as reviews alongside the code.

## 1. Team and roles (baseline from OD-006)

| Role | From | Responsibilities |
| --- | --- | --- |
| Founder, technical lead | Now | Architecture, sync engine, reviews, releases, partner and compliance liaison |
| Full-stack developer 1 | Per OD-006 (planning assumption 2027-04-01) | API and data (NestJS, PostgreSQL), finance and inventory modules |
| Full-stack developer 2 | Per OD-006 (planning assumption 2027-04-01) | POS desktop (Angular, Electron), printing and devices, admin web |
| Product designer (part-time) | 2027-03-01 | Design system, POS and admin screens, templates, usability tests |
| Field onboarding and sales | 2027-08-01 | Pilots, onboarding, support, hardware kits, partner recruitment |
| Chartered accountant (engaged) | M03, M10 | GST design review, report validation |
| Native Tamil reviewer | From M04 | Every customer-facing string |

## 2. Repository layout (Nx monorepo, pnpm)

```
webshopify-one/
├── apps/
│   ├── api/            NestJS (Fastify) HTTP API, sync endpoints, webhooks
│   ├── worker/         BullMQ consumers, schedulers, report materialisation
│   ├── admin-web/      Angular: entry site for one.webshopify.in, sign-in, admin and owner PWA
│   ├── sites-web/      Angular SSR tenant websites and stores
│   ├── pos-desktop/    Angular UI + Electron shell (ADR-002), device adapters, SQLite
│   └── e2e/            Playwright suites per app
├── libs/
│   ├── domain/<module>/        core, catalog, inventory, sales, purchase, ledger, crm, sites, store, payments, sync, notifications, …
│   ├── shared/contracts/       DTOs, event schemas, OpenAPI types shared by api, pos and web
│   ├── shared/ui/              Design system components (Angular)
│   ├── shared/i18n/            Tamil and English resources
│   ├── shared/tax/             Effective-dated tax resolution used by api and pos
│   ├── shared/printing/        Receipt and label rendering (HTML to raster, ESC/POS, ZPL)
│   └── shared/testing/         Fixtures, simulation harness for sync
├── infra/                     Docker Compose for local, staging and production; NGINX; migrations tooling
├── docs/                      Generated API docs; this repository's Docs/ stays the planning record
└── tools/                     Lint rules for module boundaries, release scripts
```

Module boundary rules in Nx forbid imports across `libs/domain/*` except through each module's public API, and forbid `apps/*` from importing another app.

## 3. Environments

| Environment | Purpose | Data |
| --- | --- | --- |
| Local | Development; Docker Compose with PostgreSQL 18, Valkey, object-storage emulator; seed data for a grocery, a general store and a restaurant | Synthetic |
| Preview | Per pull request for web apps where cheap | Synthetic |
| Staging | Integration, pilot previews, release rehearsal; production images. The same tile as production with its own settings, secrets, database and host name, on the company's server (ADR-013); ready, not started | Synthetic plus anonymised copies for migration rehearsals |
| Production | Pilots now: one 6DAiNAS-OS tile on the company's server behind the main website's Cloudflare Tunnel, live at `one.webshopify.in` since 2026-12-30 (OD-008, ADR-013). General availability: decided again before M11 (rented machines in an India region stay the plan for growth) | Real; a daily encrypted backup with a weekly restore drill now; point-in-time recovery with rented machines |

Secrets per environment: on the company's server, a settings file that only its owner can read and Git ignores (`scripts/deploy/init-env.mjs`); with rented machines, the provider's secret store. Never in the repository or in images. How the tile is installed, released and backed up: `Docs/Operations/Runbooks/Deployment.md`.

## 4. Branching and reviews

- Trunk-based: short-lived branches from `main`, pull request with at least one review, squash merge.
- `main` is always deployable to staging; production deploys from release tags `v<DDMMYYYY>`.
- Conventional commit messages; the pull request template lists the task ID (`WSO-NNN`), acceptance criteria touched, tests added, and the Development Log entry.

## 5. Continuous integration and delivery (GitHub Actions)

| Stage | Checks |
| --- | --- |
| Verify | Lint, typecheck (TypeScript 6.0.3), unit tests (Vitest), module-boundary lint, secret scan, dependency audit |
| Integration | API and sync tests against PostgreSQL in containers; tenant-isolation suite; migration up and down on a seeded database |
| End-to-end | Playwright on admin-web and sites-web; POS UI tests in Electron on a Windows runner; receipt rendering snapshots (Tamil and English) |
| Build | Container images tagged with CalVer and commit; POS installer built and signed on the Windows runner; SBOM |
| Deploy | Staging on merge to `main`; production on tag after the release checklist (`Release-Plan.md` §6) |

Sync module coverage target 90% lines and every failure scenario in `Offline-Sync-Architecture.md` §11 has an automated test; builds fail when a scenario test is missing.

## 6. Definition of done (per task)

1. Acceptance criteria met and recorded in `Docs/Project/TEST_LOG.md`.
2. Unit and integration tests added; end-to-end test where the user journey changed.
3. Tamil and English strings present and reviewed.
4. Keyboard-only operation verified for POS screens; accessibility checks pass for web screens.
5. Audit log, permissions and tenant isolation covered for new writes.
6. Documentation updated (this repository or in-code docs) and the Development Log entry written.
7. No new high or critical dependency vulnerability.

## 7. Testing strategy

| Level | Tooling | Focus |
| --- | --- | --- |
| Unit | Vitest | Tax resolution, numbering, money arithmetic, barcode parsing, label rendering |
| Property-based | fast-check | Sync idempotency and ordering; number series uniqueness |
| Integration | Testcontainers PostgreSQL, Valkey | RLS isolation, migrations, repositories, webhook processing |
| Simulation | Custom harness | Scripted days of billing with fault injection (timeouts, kills, clock skew) |
| End-to-end | Playwright | Admin, store, onboarding, domain connect flow |
| Device lab | Manual and scripted | Printers, scanners, scale, drawer on the reference PCs (`Hardware-Compatibility.md` §9); Tamil receipt legibility |
| Performance | k6 against staging; POS timers | API p95 targets; POS B1–B5 targets |
| Security | SAST, dependency audit, external penetration test before each GA | ASVS level 2 controls |
| Usability | Sessions with shop owners | M04 design, M07 alpha, M11 beta |

## 8. Release engineering

Per `Docs/Plan/Release-Plan.md`: labels `DDMMYYYY`, tags `v<label>`, CalVer builds, channels alpha, beta, stable; POS auto-update per channel with N-2 server support; forward-only migrations with rehearsed rollback; release checklist and 72-hour on-call.

## 9. Maintenance cadence (from verified release schedules)

| Component | Cadence | Plan |
| --- | --- | --- |
| Electron | Major every 8 weeks; ~6 months support | Quarterly POS runtime update with device regression |
| Angular | Major yearly (June) | Upgrade sprint each July; Nx migrations twice a year |
| Node.js | Yearly major in April, LTS in October | Adopt the new LTS the following quarter |
| PostgreSQL | Yearly major | Upgrade when the managed provider offers it; rehearse on staging |
| Dependencies | Weekly automated update pull requests | Security fixes within 7 days |
| Tax and compliance configuration | As notified | Effective-dated rows; no code release needed |

## 10. Observability and operations

OpenTelemetry 3.x traces, metrics and logs from `api`, `worker` and `sites-web`; dashboards per tenant health, sync lag, rejection counts, webhook failures; alerts to the on-call channel; POS health pings and on-demand log bundles; runbooks for restore, tenant export, domain issues and terminal replacement.

## 11. Documentation duties

Architecture documents and ADRs are updated in the same pull request as the change they describe; `Docs/Project/` records are updated per the protocol in `AGENTS.md`; customer-facing help is written in Tamil and English alongside features, not after.

## 12. Risks specific to engineering

| Risk | Mitigation |
| --- | --- |
| ORM churn (Prisma 8) | ADR-007 at M03; repository interfaces isolate the ORM |
| Electron update burden | Device adapter layer and automated device smoke tests |
| Tamil rendering defects on budget printers | Raster pipeline with font fallback; tested-model list |
| Sync defects reaching shops | Simulation harness in CI; alpha before any wider release |
| Single technical lead | Documentation first; pairing on the sync engine; code ownership shared from M05 |
