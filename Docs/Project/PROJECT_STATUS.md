# Project Status

Status: Living record · Owner: Founder · Last updated: 2026-12-30

## Where we are

| Item | State |
| --- | --- |
| Stage | M05 Platform Core (development started 2026-12-29 by OD-019), with M06 catalogue and stock started early; M00 discovery continues opportunistically |
| Product home | `one.webshopify.in` (OD-022): introduction, sign-in and the application. A visitor starts a 5-day demo or a paid account (OD-023). Design: `Docs/Architecture/System-Design.md`. Built and tested in both languages (WSO-028); the pages follow the look of `www.webshopify.in` (OD-027, WSO-031). **Running** as one tile on the company's server behind the main website's Cloudflare Tunnel (OD-008, ADR-013, WSO-030), checked there on 2026-12-30. Not reachable from the internet yet: the owner adds the route in Cloudflare (`Docs/Operations/Runbooks/Deployment.md`). Not open to the public: SMS sender (OD-029; codes are passed on by a person meanwhile), legal texts (OD-026), opening date (OD-025) |
| Next release | 01012027 Foundation: documentation set (plus any M05 scaffold) on `main`, tagged `v01012027`; then 01062027 Retail Alpha |
| Production development | Authorised early by OD-019 (2026-12-29); G10 recorded as passed; G01–G09 remain review checkpoints |
| Repository | Public (OD-003) |
| Project board | https://github.com/users/webshopify-india/projects/1 |

## Done so far

- Research export from 29 December 2026 reviewed; eight material corrections identified (see `Docs/Plan/Development-Roadmap.md` §7).
- Four fact-checks against primary sources complete (market and competitors; compliance and payments; technology and platform; hardware and integrations); 71 claims logged in `Docs/Research/Research-Verification-Log.md`.
- Research documents: market, competitors, compliance, hardware, integrations, interview plan, benchmark plan, retail, restaurant and hotel requirements.
- Product: vision, scope, PRD v0, feature registry v0, acceptance criteria v0, market pitch.
- Business: pricing strategy with support-cost model, business model, go-to-market.
- Architecture: system, multi-tenant, offline sync, database, custom domain, security, technology stack; ADR-001 to ADR-006.
- Plan: conventions, roadmap with dated milestones M00 to M21 and gates G01 to G14, release plan from 01012027, development plan, machine-readable schedule.
- GitHub: labels, 22 milestones, 36 issues and 36 board items created from the schedule.

## In progress

- Pull request for release 01012027; wiki home page (WSO-001, WSO-004).
- M00 interview and pilot kit written (`Docs/Research/Interview-Kit/`, WSO-017); interviews can start 5 January once OD-017 names towns and interviewers.
- UI design started early (WSO-018): design system v1 and the POS billing concept are live as artifacts (links in `Docs/Design/README.md`); next artboards: payment and change, shift close, admin dashboard, onboarding, website templates.

## Blocked or waiting on the owner

- OD-004 publication of raw export and posters.
- OD-006 team and capacity confirmation.
- OD-014 chartered accountant engagement for G08.
- OD-017 pilot geography and interviewers.
- OD-007 prices and OD-009 payment partner: paid sign-up cannot open without both (WSO-029).
- The route for `one.webshopify.in` in the Cloudflare dashboard (hosting itself is decided and built: OD-008); OD-021 monitoring providers.
- OD-028 a copy of the daily backups off the server; OD-029 the SMS sender for sign-in codes.
- OD-011 the domain for customer websites, now that `one.webshopify.in` is the product's own host.
- OD-024 rules at the end of a demo; OD-025 the opening date of public sign-up; OD-026 legal texts for the entry site.
- OD-020 making the repository private.

## Next steps

1. M05 so far (all green locally; CI green through WSO-021, the WSO-022 run adds the browser suite): workspace and core schema with row-level security (WSO-019); OTP sign-in, sessions, organisation selection and terminal device registration (WSO-020); permissions, entitlements and audit (WSO-021); admin web shell on the design tokens with Tamil and English as equals (language follows the person and is kept on the account), shared i18n and ui libraries, and a Playwright suite that walks the owner's first day in both languages against the real API (WSO-022); JSON logs with request ids and tenant context, uniform error answers, readiness detail, encrypted backups and a restore drill that runs in CI (WSO-023, M05 exit criterion met); people and roles with the cashier PIN model and the People page (WSO-024). M06 has started early with the catalogue core: effective-dated GST schedule, units, bilingual products with barcodes, search, validate-then-commit CSV import and the Products and Import pages (WSO-025, ADR-010); the append-only stock ledger with manual entries, the negative-stock setting, low-stock and exception lists, and the Stock page (WSO-026). Remaining in M05: hosting-dependent pieces (traces, error tracking, uptime, WAL archiving: OD-008, OD-021) and e-mail sign-in. Next in M06: batches and expiry, stock counts, purchases with goods receipt, in-store barcodes and labels. Since 2026-12-30 M05 also carries the product's home and accounts: the system design is written (WSO-027) and built (WSO-028): the entry site in Tamil and English, self-service 5-day demo accounts, account states with a read-only gate, the plan page, and a payment mechanism that works with a development provider only. Paid sign-up with real money is WSO-029, blocked on OD-007 and OD-009.
2. Owner decides OD-020 (make the repository private before business logic lands), OD-006 (team) and OD-008/OD-009 (hosting, gateway).
3. Owner reviews pull request #38 and the pending OD entries; merge and tag `v01012027` on or after 2027-01-01.
4. M01 benchmark from 2027-01-05 to confirm or reopen ADR-002; M06 catalogue and inventory from 2027-02-01.
5. Interviews and alpha-shop recruitment continue opportunistically (OD-017 when they start).
