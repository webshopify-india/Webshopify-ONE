# Webshopify One

**One Business. One Platform. Complete Control.**

Webshopify One is a proposed business operating system for Indian micro, small and medium businesses, built by [Webshopify India](https://www.webshopify.in). A shop, restaurant or small hotel gets its own website, an offline-capable billing counter, stock, customers and credit, employees and accounts in one subscription, in Tamil and English first.

> **Stage: M07 — the Windows billing counter, ahead of plan; the platform core (M05) and catalogue, stock and purchases (M06) are built but for a few open points.** Where everything stands: [`Docs/Project/PROJECT_STATUS.md`](Docs/Project/PROJECT_STATUS.md). Production development was authorised early on 2026-12-29 (OD-019) and runs alongside the remaining discovery checkpoints. The v0 research, requirements, architecture and design documents here are the working baseline; application code lives under `apps/`, `libs/` and `infra/`. See `Docs/Plan/Development-Roadmap.md`.

## The product's home

`one.webshopify.in` is the product's home (OD-022): the introduction in Tamil and English, sign-in and the application all start there. A visitor can start a **5-day demo** or choose a paid plan (OD-023). The entry site, the 5-day demo and the plan page are built in this repository and tested in both languages (WSO-028). The pages follow the look of [www.webshopify.in](https://www.webshopify.in) (OD-027). The product runs as one tile on the company's own server, behind the Cloudflare Tunnel of the main website (OD-008, ADR-013, WSO-030); it is live at [one.webshopify.in](https://one.webshopify.in) since 2026-12-30, not yet open to the public. Until the payment partner and prices are decided no paid plan can be bought, and until an SMS sender is registered sign-in codes are passed on by a person, which suits a pilot and not public sign-up (ADR-014). How everything fits together, with diagrams: [`Docs/Architecture/System-Design.md`](Docs/Architecture/System-Design.md).

## Releases

| Label | Name | Planned | Status |
| --- | --- | --- | --- |
| 01012027 | Foundation (this documentation set) | 2027-01-01 | In preparation |
| 01042027 | Design Freeze | 2027-04-01 | Planned |
| 01062027 | Retail Alpha | 2027-06-01 | Planned |
| 01102027 | Retail Beta | 2027-10-01 | Planned |
| 01012028 | Webshopify One Retail (GA) | 2028-01-01 | Planned |
| 01072028 | Webshopify One Restaurant (GA) | 2028-07-01 | Planned |
| 01012029 | Webshopify One Hotel (GA) | 2029-01-01 | Planned |
| 01012030 | Webshopify One Complete (GA) | 2030-01-01 | Planned |

Release labels are dates written `DDMMYYYY`. Details: `Docs/Plan/Release-Plan.md`.

## Where to read

| Question | Document |
| --- | --- |
| What are we building and for whom? | `Docs/Business/Product-Vision.md`, `Docs/Business/Market-Pitch.md` |
| What is in each release? | `Docs/Product/Product-Scope.md`, `Docs/Product/Feature-Registry.md` |
| What did we verify about the market, competitors, laws, hardware and partners? | `Docs/Research/` (start with `Research-Verification-Log.md`; raw fact-check reports in `Docs/Research/Raw/`) |
| What does each business type need? | `Docs/Research/Retail-Business-Requirements.md`, `Restaurant-Requirements.md`, `Hotel-PMS-Requirements.md` |
| What must the product comply with? | `Docs/Research/Compliance-Requirements.md` |
| Which hardware and integrations are realistic? | `Docs/Research/Hardware-Compatibility.md`, `Docs/Research/Integration-Landscape.md` |
| How does everything work, end to end? | `Docs/Architecture/System-Design.md` |
| How is it installed, updated and backed up on the server? | `Docs/Operations/Runbooks/Deployment.md` (one tile, ADR-013) |
| How is the system designed and on which stack? | `Docs/Architecture/System-Architecture.md`, `Docs/Architecture/Technology-Stack.md` and the documents beside them; decisions in `Docs/Architecture/Decisions/` |
| What does it cost and how is it priced? | `Docs/Business/Pricing-Strategy.md`, `Docs/Business/Business-Model.md`, `Docs/Business/Go-To-Market-Strategy.md` |
| When does what happen, and how do we build it? | `Docs/Plan/Development-Roadmap.md`, `Docs/Plan/milestones.json`, `Docs/Plan/Release-Plan.md`, `Docs/Plan/Development-Plan.md` |
| How do we work and record progress? | `Docs/CONVENTIONS.md`, `AGENTS.md`, `Docs/Project/` |
| What has the owner decided or still needs to decide? | `Docs/Project/Owner-Decision-Register.md` |

## Project tracking

- Board: https://github.com/users/webshopify-india/projects/1
- Milestones and gates: GitHub milestones `M00` to `M21`, issues labelled `type: milestone` and `type: gate`, generated from `Docs/Plan/milestones.json` by `scripts/github/sync-milestones.mjs`
- Wiki: https://github.com/webshopify-india/Webshopify-ONE/wiki
- Discussions: https://github.com/webshopify-india/Webshopify-ONE/discussions

## Rules this repository follows

1. Business outcome first, technology second. Every document starts from the customer's problem.
2. No invented evidence. Figures carry sources; unknowns are marked `[TBD]` or `[UNVERIFIED]`.
3. Artifact first. Research, requirements, architecture and design are approved before code.
4. Compliance is part of the product, not a later add-on.
5. Customer data and pilot identities never appear in this public repository.

## Brand

Webshopify One is a product of Webshopify India, the technology and business solutions brand of [TBD: confirm parent organisation name and legal entity]. The repository is public during discovery and may be made private later (OD-003).

Copyright © 2026 Webshopify India. All rights reserved unless a licence file states otherwise (OD-013).
