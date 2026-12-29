# Conventions

Status: Approved for use from release 01012027 · Owner: Founder · Last updated: 2026-12-29

These rules keep every document, issue and release in this repository consistent. Change them only through an entry in `Docs/Project/Owner-Decision-Register.md`.

## 1. Identifiers

| Thing | Format | Example | Where defined |
| --- | --- | --- | --- |
| Milestone | `M` + two digits | `M07` | `Docs/Plan/milestones.json` |
| Approval gate | `G` + two digits | `G10` | `Docs/Plan/milestones.json` |
| Release train | `R` + digit | `R1` | `Docs/Plan/Release-Plan.md` |
| Release label | `DDMMYYYY` (see §3) | `01012027` | `Docs/Plan/Release-Plan.md` |
| Module code | upper-case word | `POS`, `INV`, `SITES` | §2 |
| Feature | `F-<MODULE>-NNN` | `F-POS-012` | `Docs/Product/Feature-Registry.md` |
| Requirement | `REQ-<EDITION>-NNN` | `REQ-RET-004` | `Docs/Research/*-Requirements.md` |
| Acceptance criterion | `AC-<MODULE>-NNN` | `AC-POS-003` | `Docs/Product/Acceptance-Criteria.md` |
| Architecture decision | `ADR-NNN` | `ADR-002` | `Docs/Architecture/Decisions/` |
| Owner decision | `OD-NNN` | `OD-001` | `Docs/Project/Owner-Decision-Register.md` |
| Work task | `WSO-NNN` | `WSO-014` | `Docs/Project/TASKS.md` |
| Repository issue record | `ISS-NNN` | `ISS-002` | `Docs/Project/ISSUES.md` |
| Research claim | `RC-NNN` | `RC-017` | `Docs/Research/Research-Verification-Log.md` |

Numbers are never reused. A cancelled item keeps its number and is marked `CANCELLED`.

## 2. Module codes

| Code | Product name | Scope |
| --- | --- | --- |
| `ADMIN` | One Admin | Organisation, branches, users, roles, audit, entitlements, subscription |
| `POS` | One POS | Windows offline billing terminal, receipts, shifts, counter payments |
| `INV` | One Inventory | Products, units, barcodes, batches, stock ledger, labels, counts, transfers |
| `PURCHASE` | One Purchase | Suppliers, purchase bills, goods receipt, returns, supplier dues |
| `FIN` | One Finance | Day book, GST reports, ledgers, expenses, cash and bank, exports |
| `CRM` | One CRM | Customers, kadan (credit) ledger, purchase history, loyalty (later) |
| `SITES` | One Sites | Website builder, templates, hosting, custom domains, SEO |
| `STORE` | One Store | Online catalogue, cart, checkout, pickup and delivery, orders |
| `PAY` | One Payments | UPI and card collection, gateway webhooks, reconciliation |
| `RESTO` | One Restaurant | Tables, KOT, KDS, recipes, QR ordering, food aggregators |
| `HOTEL` | One Hotel | Front desk, rooms, reservations, housekeeping, booking engine |
| `PEOPLE` | One People | Attendance, leave, employee portal, payroll |
| `MKT` | One Marketing | Campaigns, offers, WhatsApp messaging |
| `ANALYTICS` | One Analytics | Dashboards, reports, alerts |
| `CONNECT` | One Connect | Public API, webhooks, integrations |
| `AI` | One AI | Assistant, insights, automation |
| `MOBILE` | Mobile apps | Owner, employee, inventory scanner and customer apps |
| `PLATFORM` | Platform | Monorepo, CI/CD, infrastructure, observability, security tooling |

## 3. Release labels

Public release labels use the owner's chosen format `DDMMYYYY`: the planned ship date written day-month-year with no separators. The first label is `01012027`, the Foundation release (this documentation set). The internal build version for installers and packages is the same date in CalVer form `YYYY.MM.DD` (for example `2027.1.1`), which stays valid for semantic-version tooling such as the POS auto-updater. One release per channel per day; an emergency fix ships the next day under the next day's label. Details: `Docs/Plan/Release-Plan.md`.

## 4. Document header

Every document starts with a title and a status line:

```
# Title
Status: Draft | In review | Approved | Superseded · Owner: <role> · Last updated: YYYY-MM-DD
```

Dates inside documents are ISO `YYYY-MM-DD`. Only release labels use `DDMMYYYY`.

## 5. Evidence rules

1. Every market figure, price, legal rule or version pin carries a source and an access date, either inline or in `Docs/Research/Research-Verification-Log.md`.
2. A fact that could not be verified is written as `[UNVERIFIED: what was claimed]`, never as a plain statement.
3. A business fact that only the owner can supply is written as `[TBD: what is needed]`.
4. Nothing in this repository invents customers, testimonials, metrics or results. Performance numbers are targets until `Docs/Project/TEST_LOG.md` records a measurement.
5. Pricing is a hypothesis until `Docs/Project/Owner-Decision-Register.md` records approval.

## 6. Status vocabulary

Tasks, issues and milestones use: `BACKLOG`, `READY`, `IN PROGRESS`, `BLOCKED`, `REVIEW`, `COMPLETED`, `REOPENED`, `CANCELLED`. A milestone is `COMPLETED` only when every exit criterion in `Docs/Plan/milestones.json` has evidence recorded in `Docs/Project/TEST_LOG.md` or `Docs/Project/DEVELOPMENT_LOG.md`.

## 7. Language

Documents are written in plain English for business readers first and engineers second. Tamil business terms are kept where they are the clearest word (maligai kadai, kadan) and explained on first use. Customer-facing text is produced in Tamil and English.

## 8. Folders

| Folder | Holds |
| --- | --- |
| `Docs/Research/` | What we learned and verified; `Raw/` keeps the fact-check reports as delivered |
| `Docs/Business/` | What we sell, to whom, at what price, and how we reach them |
| `Docs/Product/` | PRD, scope, feature registry, acceptance criteria |
| `Docs/Architecture/` | System design; `Decisions/` holds ADRs |
| `Docs/Design/` | UI/UX sources and exports |
| `Docs/Plan/` | Roadmap, milestones, releases, development plan |
| `Docs/Project/` | Living engineering records: status, tasks, logs, issues, owner decisions |
| `Docs/Operations/` | How the running system is operated; `Runbooks/` holds step-by-step procedures (backup and restore, incidents) |
| `Docs/Promotional Posters/`, `Docs/Research & ChatGPT Chat/` | Owner's source material (local, not published yet) |
| `scripts/` | Repository automation |
| `apps/`, `libs/`, `infra/` | Application code and deployment (production development authorised by OD-019 on 2026-12-29) |

File names use Title-Case-With-Hyphens for documents and lower-case for code.
