# Release Plan

Status: Draft for founder approval · Owner: Founder · Last updated: 2026-12-29

## 1. Release labels

The owner has set the public release label format to **`DDMMYYYY`**: the planned ship date written day, month, year with no separators. The first label is **`01012027`**, the Foundation release. Examples: `01062027` (1 June 2027), `01012028` (1 January 2028).

| Use | Format | Example | Notes |
| --- | --- | --- | --- |
| Public release label (website, release notes, support) | `DDMMYYYY` | `01012028` | Owner's chosen format |
| Git tag | `v` + label | `v01012028` | One tag per label on `main` |
| Build and package version (installers, containers, auto-updater) | CalVer `YYYY.MM.DD` | `2028.1.1` | Same date; valid for semantic-version tooling, sorts correctly |
| Container image tag | label and build version | `01012028`, `2028.1.1`, plus the commit hash | Immutable |
| API version | `v1`, `v2` | `/api/v1` | Independent of release dates; breaking changes bump it |
| Database migrations | timestamped files | `20280101_1200_add_batches` | Forward-only; see Development-Plan |

Rules:

1. One release per channel per day. An emergency fix ships the next day under the next day's label; it is never a second label on the same day.
2. A label is fixed when the release is planned. If the ship date moves inside the window, the label stays and the release notes state the actual date. If it moves outside the window, the label changes and an OD entry records why.
3. Release notes are written in Tamil and English for every stable release and in English for alpha and beta.

## 2. Channels

| Channel | Who receives it | Purpose | Exit to next channel |
| --- | --- | --- | --- |
| `docs` | Repository readers | Documentation releases in P0 (01012027, 01042027) | Gate passed |
| `alpha` | Two to three pilot shops, internal | Daily billing on the first POS build | Three weeks of daily billing, exit criteria of M07 |
| `beta` | Ten to fifteen pilot shops | Full retail product under real load | G11 |
| `stable` | All subscribers | General availability | — |

POS terminals follow the channel set on their organisation. A terminal on `alpha` or `beta` shows the channel on its screen and receipts carry no channel marker.

## 3. Planned releases

| Label | Name | Train | Channel | Planned date | Window | Scope summary |
| --- | --- | --- | --- | --- | --- | --- |
| 01012027 | Foundation | R0 | docs | 2027-01-01 | — | Verified research pack, product vision and scope, architecture baseline, roadmap, governance. No application code. |
| 01042027 | Design Freeze | R0 | docs | 2027-04-01 | — | Approved PRD, feature registry, acceptance criteria, architecture, database design, UI/UX master; G10 passed. |
| 01062027 | Retail Alpha | R1 | alpha | 2027-06-01 | — | Offline Windows POS with GST billing, inventory, labels, basic kadan ledger, owner dashboard. Pulled forward from 01082027 by OD-019. |
| 01102027 | Retail Beta | R1 | beta | 2027-10-01 | — | Adds One Sites, One Store, finance and GST reports, full ledgers, onboarding automation. Pulled forward from 01112027 by OD-019. |
| **01012028** | **Webshopify One Retail** | R1 | stable | 2028-01-01 | to 2028-03-01 | General availability for maligai kadai, departmental and specialty stores: single-counter POS, inventory, purchases, kadan, finance, website, online store, owner PWA. |
| 01032028 (planned) | Retail 1.1 | R1 | stable | 2028-03-01 | to 2028-04-01 | Multi-counter LAN coordination, e-invoice through a GSP, e-way bill (if demanded), textile and electronics depth (serial numbers, IMEI, warranty). |
| **01072028** | **Webshopify One Restaurant** | R2 | stable | 2028-07-01 | to 2028-09-01 | Restaurant POS, tables, KOT, KDS, recipes, QR ordering, online food orders, aggregator integration through a partner. |
| **01012029** | **Webshopify One Hotel** | R3 | stable | 2029-01-01 | to 2029-03-01 | Hotel PMS with direct booking, HRMS and payroll, owner and inventory mobile apps. |
| **01012030** | **Webshopify One Complete** | R4 | stable | 2030-01-01 | to 2030-03-01 | CRM and marketing automation, OTA and aggregator partner integrations, AI assistant, enterprise and franchise features, public API. |

Detailed scope per release: `Docs/Product/Product-Scope.md`. Feature-level mapping: `Docs/Product/Feature-Registry.md`.

## 4. Support and upgrade policy

| Component | Policy |
| --- | --- |
| Cloud platform | Continuous deployment to staging; stable releases deployed in a maintenance window announced 48 hours ahead; zero-downtime where the migration allows |
| POS terminal | Auto-update on the terminal's channel; updates download in the background and install at shift close or on next start. The server supports the current stable and the two previous stable POS versions (N-2). Older terminals are warned, then blocked from sync after 90 days |
| Mobile apps | Store releases follow the stable label; minimum supported version enforced by the API |
| Database | Forward-only migrations shipped with the release; every stable release has a tested rollback plan (restore from pre-release backup plus replay window) |
| API | `v1` frozen at R1 GA; additive changes only; a breaking change creates `v2` with a twelve-month overlap |
| Tax and compliance configuration | Versioned rules effective by date, deployable without a code release |

## 5. Hotfixes

A hotfix is a release limited to defect fixes with no schema change unless unavoidable. It follows the one-per-day rule, carries the next day's label, runs the full automated suite, and is noted in the release notes of the next planned release.

## 6. Release checklist (stable)

1. Exit criteria of the milestone recorded with evidence in `Docs/Project/TEST_LOG.md`.
2. Lint, typecheck, unit, integration, end-to-end and accessibility checks green in CI on the release commit.
3. Migration dry-run on a production snapshot; rollback plan written.
4. Performance targets re-measured on the reference PC and staging.
5. Security checklist and dependency audit complete; secrets rotated if any were exposed in the cycle.
6. Release notes in Tamil and English; help content updated.
7. Support team briefed; on-call named for the 72 hours after release.
8. Tag `v<label>` on `main`; build artefacts published with the CalVer version; POS channel updated.
9. Post-release review within seven days, recorded in `Docs/Project/DEVELOPMENT_LOG.md`.

## 7. The first release: 01012027

Release 01012027 is this repository as merged to `main` on or after 1 January 2027: the verified research pack, product vision and scope, architecture baseline, roadmap, release plan and governance records. Tag it `v01012027` at merge. Since OD-019 (2026-12-29) the M05 platform scaffold may also be on `main` by then; the documents remain the release's substance and the code is pre-alpha.
