# Tasks

Status: Living record · Owner: Founder · Last updated: 2026-12-29

Statuses: BACKLOG, READY, IN PROGRESS, BLOCKED, REVIEW, COMPLETED, REOPENED, CANCELLED. A task is COMPLETED only when its acceptance criteria and verification are recorded.

| ID | Task | Milestone | Status | Acceptance criteria | Notes |
| --- | --- | --- | --- | --- | --- |
| WSO-001 | Foundation documentation set for release 01012027: conventions, roadmap, release plan, vision, scope, architecture baseline, governance records | M00 | IN PROGRESS | Every document listed in README "Where to read" exists with a status header; no unverified figure stated as fact; PR opened against `main` | Started 2026-12-29 |
| WSO-002 | Verify the December 2026 research export: market, competitors, compliance, technology, hardware; write `Docs/Research/` documents and the verification log | M00 | REVIEW | Each claim in the export has a row in `Research-Verification-Log.md` with verdict and source; raw reports saved under `Docs/Research/Raw/` | Four reports delivered; 71 claims logged; owner review pending |
| WSO-003 | Create GitHub labels, milestones M00–M21, issues for milestones and gates, and populate project board #1 with dates | M00 | REVIEW | `sync-milestones.mjs` runs without error; board shows 36 items with Status, Priority, Size, Start and Target dates | Done 2026-12-29 (TEST_LOG); sub-issue links failed (ISS-008) |
| WSO-004 | Wiki home page and navigation linking to repository documents | M00 | READY | Wiki Home lists stage, releases and document map | After PR is opened |
| WSO-005 | Customer interview programme: recruit and schedule 50 interviews per `Customer-Interview-Plan.md` | M00 | BLOCKED | 50 interviews scheduled across the quotas | Needs OD-017 (towns and interviewers); kit ready in `Docs/Research/Interview-Kit/` (WSO-017) |
| WSO-006 | M01 benchmark prototype: same Angular POS screen packaged with Electron and Tauri; printer, scanner, scale, drawer tests | M01 | BACKLOG | `Technology-Benchmark-Report.md` with measurements against `Technology-Benchmark-Plan.md`; ADR-002 drafted | Starts 2027-01-05; hardware purchase list in the plan |
| WSO-007 | Competitor trials: hands-on trials of at least four direct competitors with notes | M00 | BACKLOG | Trial notes appended to `Competitor-Analysis.md`; G01 criteria met | Needs trial accounts |
| WSO-008 | Engage a chartered accountant for GST design review (G08) | M03 | BLOCKED | Named reviewer, review date, written findings | Needs OD-014 |
| WSO-009 | Pilot recruitment: five letters of intent | M00 | BACKLOG | Five signed LOIs; pilot profiles recorded without personal data | Needs OD-012 and OD-018 |
| WSO-010 | Decide publication of the raw export and posters | M00 | BLOCKED | OD-004 decided; `.gitignore` adjusted accordingly | Owner decision |
| WSO-011 | Research documents: India-Market-Research, Competitor-Analysis, Compliance-Requirements, Hardware-Compatibility, Integration-Landscape, Technology-Stack | M00 | REVIEW | Documents written from the raw reports with sources and dates; unverified items marked | Written 2026-12-29 |
| WSO-012 | Requirements by business type: Retail, Restaurant, Hotel | M02 | REVIEW | Numbered REQ entries with priority and release mapping | v0 in 01012027; frozen at M02 after interviews |
| WSO-013 | PRD, Feature Registry and Acceptance Criteria v0 | M02 | REVIEW | F-IDs and AC-IDs for every R1 feature; mapped to releases | v0 in 01012027; v1 frozen at M02 |
| WSO-014 | Architecture baseline: system, multi-tenant, offline sync, database, custom domain, security, technology stack; ADR-001 to ADR-006 | M03 | REVIEW | Documents reviewed for consistency with scope; open questions listed | v0 in 01012027; approved at G07/G08; ADR-007 (ORM) and ADR-008 (cache and queue) opened for M03 |
| WSO-015 | Business documents: Pricing Strategy with support-cost model, Business Model, Go-To-Market | M00 | REVIEW | Hypotheses labelled; cost inputs sourced; decisions listed for G04 | Written 2026-12-29 |
| WSO-016 | Development Plan (team, monorepo, environments, CI/CD, definition of done, testing, maintenance cadence) | M05 | REVIEW | Consistent with Technology-Stack pins and Release-Plan | v0 in 01012027; confirmed at G10 |
| WSO-017 | M00 interview and pilot kit: bilingual concept sheet, Tamil interview guide, capture template and field guide, pilot letter-of-intent template, competitor trial checklist, scheduling plan | M00 | REVIEW | Interviewers can run an interview from the kit alone; no prices on the concept sheet; capture template has every §5 field with allowed values; personal data stays in the ignored `private/` folder; owner decisions marked [TBD] | Written 2026-12-29 in `Docs/Research/Interview-Kit/`; Tamil wording to be read once by a native reviewer before printing |
