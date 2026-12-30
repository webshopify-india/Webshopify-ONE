# Test Log

Status: Living record · Owner: Founder · Last updated: 2026-12-29

Every verification claim in this repository points to an entry here. Statuses: PASS, FAIL, NOT TESTED, PARTIAL.

| Date | Task | What was run | Environment | Expected | Actual | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-29 | WSO-003 | `node -e` validation of `Docs/Plan/milestones.json`: parse, count, start ≤ target for every milestone, every gate references an existing milestone | Local, Node v22.24.0 | Parses; 22 milestones, 14 gates, 8 releases; no errors | 22 / 14 / 8; no date or reference errors | PASS |
| 2026-12-29 | WSO-003 | `node scripts/github/sync-milestones.mjs --dry-run` (read-only against GitHub) | Local, gh CLI authenticated | Lists planned labels, 22 milestones, 36 issues; no mutations | As expected; "Dry run complete." | PASS |
| 2026-12-29 | WSO-003 | `node scripts/github/sync-milestones.mjs` (live) | Local → github.com `webshopify-india/Webshopify-ONE`, user project #1 | 12 labels; 22 repository milestones with due dates; 36 issues (22 milestone, 14 gate) with labels and milestones; 36 project items with Status, Priority, Size, Start date, Target date | Milestones 22, issues 36, board items 36; spot check M06 item shows Priority P0, Size L, Status Backlog, Start 2027-05-01, Target 2027-06-15 | PASS |
| 2026-12-29 | WSO-003 | Sub-issue linking of gate issues under milestone issues (`POST …/issues/{n}/sub_issues`) | Same | 14 gates attached as sub-issues | `GET …/sub_issues` returned HTTP 404 for issue #1; the script skipped linking | FAIL (non-blocking) — suspected cause: sub-issues REST endpoint not available for this repository or plan; not caused by document changes; unresolved (ISS-008) |
| 2026-12-29 | WSO-001 | Mermaid rendering of the roadmap Gantt and architecture diagrams on GitHub | — | Diagrams render on github.com | Not viewable until the branch is pushed | NOT TESTED |
| 2026-12-29 | WSO-001 | Relative links in README and issue bodies resolve on `main` | — | All links resolve | Documents are not on `main` until the pull request merges | NOT TESTED |
| 2026-12-29 | WSO-002 | Fact-check of the research export: four independent checks against primary sources (market and competitors; compliance and payments; technology and platform; hardware and integrations) | Web, 2026-12-29 | Every claim gets a verdict with source and date | Four reports in `Docs/Research/Raw/`; 71 claims logged in `Docs/Research/Research-Verification-Log.md` (confirmed, corrected, partly, unverified or new); unverified items carried into the log's section F | PASS (with unverified items listed) |
| 2026-12-29 | WSO-001 | Consistency check of the invoice series format against CGST Rule 46(b) (≤ 16 characters) | Desk check | Example number within 16 characters | First draft example was 17 characters; corrected to `IVNR2/28/000417` (15) in Offline-Sync-Architecture §5 and Database-Design | PASS after fix (ISS-009) |
