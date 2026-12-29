# Owner Decision Register

Status: Living record · Owner: Founder · Last updated: 2026-12-29

Decisions only the owner can take. `DECIDED` entries carry the date and the decision; `PENDING` entries state what is needed and by when. Nothing in the repository treats a pending decision as made.

| ID | Decision | Status | Date | Record |
| --- | --- | --- | --- | --- |
| OD-001 | Product name and positioning: "Webshopify One — the complete business operating system for Indian small businesses" | PENDING (G05) | — | Draft in `Docs/Business/Product-Vision.md`. Needed by 2027-03-10. |
| OD-002 | Release label format and first label | DECIDED | 2026-12-29 | Public release labels are `DDMMYYYY`; the first is `01012027`. Recorded in `Docs/Plan/Release-Plan.md`. |
| OD-003 | Repository visibility | DECIDED | 2026-12-29 | Public for now; may be made private later. Pricing, go-to-market and competitor material are therefore visible; the owner accepts this for the discovery phase. |
| OD-004 | Publish the raw research export and promotional posters in the repository | PENDING | — | Both stay in the project folder and are excluded by `.gitignore`. The export includes third-party images and another product's pricing. Decide whether to publish, publish a cleaned version, or keep local. |
| OD-005 | Documentation layout | DECIDED | 2026-12-29 | All documents and research live inside the project folder under `Docs/`; no temporary or external working copies. |
| OD-006 | Team and capacity for 2027 | PENDING (G10) | — | Roadmap assumes founder plus two developers from 2027-04-01, part-time designer, one field person from 2027-08-01. Confirm or state the real plan so the schedule can be re-baselined. |
| OD-007 | Pricing and plan structure | PENDING (G04) | — | Hypotheses in `Docs/Business/Pricing-Strategy.md`. Approve after interviews and the support-cost model, by 2027-02-28. |
| OD-008 | Hosting provider and region | PENDING (M03) | — | Recommendation in `Docs/Architecture/System-Architecture.md`: India region. Choose provider and budget by 2027-03-20. |
| OD-009 | Payment gateway partner | PENDING (M03) | — | Needed for UPI dynamic QR at POS and online checkout. Options compared in `Docs/Research/Raw/A2-compliance-payments.md`. Decide by 2027-03-20. |
| OD-010 | Desktop runtime for the Windows POS | PENDING (M01) | — | Electron preferred; decision belongs to ADR-002 after the benchmark, by 2027-02-15. |
| OD-011 | Platform subdomain for customer websites | PENDING (M03) | — | The export suggested `*.one.webshopify.in` as illustrative. Confirm the domain and DNS ownership. |
| OD-012 | Pilot terms | PENDING (G03) | — | Free period, hardware responsibility, support hours, data ownership and exit terms for alpha and beta shops. |
| OD-013 | Licence for repository content | PENDING | — | Currently "all rights reserved". Decide whether documents are published under a licence. |
| OD-014 | Chartered accountant and payroll professional engagement | PENDING (G08) | — | Needed for GST report design review (M03), payroll validation (M15). Name the professionals and budget. |
| OD-015 | Brand hierarchy and legal entity names | PENDING | — | Export states AsimoV MultiTech India → Webshopify India → Webshopify One. Confirm names as they must appear on invoices, website and app stores. |
| OD-016 | Support policy for shops on Windows 10 | PENDING (M01) | — | Windows 10 left Microsoft support in October 2025. Decide whether the POS supports it, for how long, and with what warning. |
| OD-017 | Pilot geography | PENDING (M00) | — | Proposal: Chennai 20 interviews, Virudhunagar 15, Sivakasi, Madurai and nearby towns 15. Confirm towns and the people who will conduct interviews. |
| OD-018 | Early-adopter pricing for pilots | PENDING (G03) | — | Whether alpha and beta shops receive lifetime or fixed-term discounted pricing. |
| OD-019 | Start production development now, ahead of gates G01–G10 | DECIDED | 2026-12-29 | The founder authorises production development to begin immediately. The v0 PRD, architecture, requirements and design system are the working baseline. M00 field validation (50 interviews, five pilot letters of intent, hands-on competitor trials) is no longer a precondition; it continues opportunistically and customer validation shifts to the alpha pilot (01062027). Risk acknowledged: pricing and scope are not yet validated by customers. G10 is recorded as passed early; G01–G09 remain review checkpoints. Schedule re-baselined in `Docs/Plan/milestones.json`. |
| OD-020 | Make the repository private before business logic lands | PENDING | — | Application code now goes into this public repository (OD-003 kept it public during discovery). The owner holds admin rights; this session cannot change visibility. Decide before the first domain module (billing, kadan, GST) is committed. |
| OD-021 | Error tracking and uptime monitoring providers (self-hosted GlitchTip or Sentry SaaS; uptime checks and alerting such as Uptime Kuma or Better Stack) | PENDING | — | Needed to finish the M05 observability deliverable beyond logs and request ids (WSO-023). Considerations: India data residency for error payloads that may carry tenant identifiers, monthly cost per the support-cost model, and who receives alerts at night. Decide together with hosting (OD-008); until then the API keeps JSON logs and request ids only. |

## How to use this register

1. When a document needs a fact or choice only the owner can give, add a `PENDING` row and reference its ID in the document as `(OD-NNN)`.
2. When the owner decides, change the status to `DECIDED`, add the date and the decision, and update the referencing documents.
3. A decision that changes the schedule also updates `Docs/Plan/milestones.json` and the roadmap.
