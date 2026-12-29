# Webshopify One — Instructions for Codex and Claude

This repository defines and later builds **Webshopify One**, Webshopify India's proposed business operating system for Indian small businesses. Read this file before changing anything.

## Product in one paragraph

A subscription platform that gives a shop, restaurant or small hotel its own website, an offline-capable billing counter with GST invoices, stock and labels, customers and kadan (credit), purchases, accounts, and later staff, marketing and an AI assistant, in Tamil and English first. Business outcome first, technology second. Retail first (maligai kadai and departmental stores, single counter), then restaurants, then hotels.

## Current stage and the one rule that matters most

Stage: **M00 Product Discovery**. **No application code is written before gate G10** (founder approval to begin production development, planned 2027-03-31). Until then the repository holds research, requirements, architecture, design and plans. Repository automation under `scripts/` is allowed.

## Sources of truth

| Topic | Read |
| --- | --- |
| Identifiers, statuses, folders, evidence rules | `Docs/CONVENTIONS.md` |
| Schedule, milestones, gates, releases | `Docs/Plan/milestones.json`, `Docs/Plan/Development-Roadmap.md`, `Docs/Plan/Release-Plan.md` |
| Scope and requirements | `Docs/Product/` and `Docs/Research/*-Requirements.md` |
| Verified facts | `Docs/Research/Research-Verification-Log.md` and `Docs/Research/Raw/` |
| Design decisions | `Docs/Architecture/` and `Docs/Architecture/Decisions/` |
| Owner decisions and open questions | `Docs/Project/Owner-Decision-Register.md` |

If a document conflicts with an assumption drawn from older material (including the December 2026 research export), the document wins.

## Evidence and honesty

- Never invent customers, testimonials, metrics, prices, legal rules or version numbers. Verify from a primary source and record the source and access date, or write `[UNVERIFIED: claim]`.
- Business facts only the owner can supply are written `[TBD: what is needed]` and listed in the Owner-Decision-Register.
- Performance numbers are targets until `Docs/Project/TEST_LOG.md` records a measurement.
- Pilot businesses and interviewees are anonymised. No personal data enters this repository.

## Files and folders

Everything lives inside this project folder, under `Docs/` for documents and `scripts/` for automation. Do not keep working copies, agent outputs or research in temporary directories; save them under `Docs/Research/Raw/` or the relevant `Docs/` folder. The owner's source material in `Docs/Research & ChatGPT Chat/` and `Docs/Promotional Posters/` stays local until OD-004 approves publishing it.

## Language and tone

Plain English for business readers first, engineers second. Keep Tamil business terms where they are the clearest word and explain them once. Customer-facing copy is produced in Tamil and English. No buzzwords, no fake urgency, no comparisons we cannot evidence.

## Work records (Docs/Project/)

Every significant piece of work has a task ID `WSO-NNN` in `Docs/Project/TASKS.md`. Allowed statuses: `BACKLOG`, `READY`, `IN PROGRESS`, `BLOCKED`, `REVIEW`, `COMPLETED`, `REOPENED`, `CANCELLED`.

Before significant work: read the task, the relevant milestone in `milestones.json`, the applicable ADRs and the acceptance criteria; set the task to `IN PROGRESS`.

During work: record meaningful changes, decisions, blockers, deviations and risks in `DEVELOPMENT_LOG.md`. Do not log file reads or reasoning.

Testing: never write "tested" without recording in `TEST_LOG.md` what was run, where, the expected and actual result, and pass, fail or not tested. Never hide a failed check.

Blocked work: mark `BLOCKED` and state exactly what unblocks it (a decision, a credential, a partner, a fact). Never fabricate the missing piece.

Decisions that affect architecture, security, data, authentication, dependencies, deployment, APIs, integrations or SEO get an ADR in `Docs/Architecture/Decisions/`. Decisions only the owner can take go to the Owner-Decision-Register as `OD-NNN`.

A task is `COMPLETED` only when its acceptance criteria and verification have passed and the records above are updated.

## Milestones and GitHub

`Docs/Plan/milestones.json` is the single source for milestones, gates and dates. Change the JSON, then run `node scripts/github/sync-milestones.mjs --dry-run` and, after review, without the flag. Do not edit generated issue wording by hand; ticking checklist boxes in issues is fine.

## Engineering behaviour (from G10 onwards)

1. Inspect the existing implementation and the ADRs before changing behaviour.
2. Reuse the platform: restaurant and hotel modules extend the retail core; they never fork it.
3. Tenant isolation is enforced in the database (row-level security), not only in code.
4. Offline billing correctness beats features: no change may risk a lost or duplicated bill.
5. Tax and compliance rules are configuration with effective dates, never hard-coded.
6. Keep changes focused; run lint, typecheck, tests and the production build; check Tamil rendering and keyboard-only operation on POS screens.
7. Never expose keys, passwords or tokens client-side or in this repository.
8. Report what changed, what was verified, and what was not.

## Session report

End a significant session with: Completed · Partially completed · Not completed · Blocked · Tests passed · Tests failed · Tests not performed · Files changed · Decisions made · New issues · Next recommended task. The report must reflect the actual repository state.
