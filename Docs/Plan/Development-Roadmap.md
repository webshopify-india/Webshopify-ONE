# Development Roadmap

Status: Draft for founder approval · Owner: Founder · Last updated: 2026-12-30 · Baseline release: 01012027

This roadmap turns the 29 December 2026 research draft into a dated plan. The machine-readable source is `Docs/Plan/milestones.json`; `scripts/github/sync-milestones.mjs` pushes it to GitHub milestones, issues and the project board. Edit the JSON first, then this document.

## 1. Planning principles

1. **Artifact first.** Research, requirements, architecture and design lead the code and are changed in the same pull request as the code they describe. The founder authorised production development early on 2026-12-29 (OD-019), so P0 and P1 now overlap: the v0 documents are the working baseline and gates G01–G09 continue as review checkpoints to their dates.
2. **Retail first, single counter first.** The first paying customers are maligai kadai and small departmental stores with one billing counter. Multi-counter coordination, restaurants and hotels follow once billing is proven.
3. **Pilot early.** Real shops bill on the alpha in August 2027, before the website builder and online store exist. Feedback from daily billing shapes everything after it.
4. **Compliance is built in.** GST invoices, bills of supply, HSN, packaged-commodity labels and privacy duties are part of the first billing release, not an add-on.
5. **Dates are commitments to re-plan, not promises.** Every phase carries a confidence level and a buffer. Later phases are re-planned after each general-availability gate.

## 2. Capacity assumption

Development started on 2026-12-29 with the founder alone (OD-019). From there the schedule assumes: the founder as technical lead full time; two full-stack developers from 1 April 2027 (date confirmed in OD-006); a part-time product designer in March and April 2027 and as needed afterwards; one field onboarding and sales person from 1 August 2027. With a smaller team the P1 to P4 durations stretch roughly in proportion. The actual team is recorded in `Docs/Project/Owner-Decision-Register.md` (OD-006) and the schedule is re-baselined when it changes.

## 3. Phases and releases

| Phase | Name | Window | Release train | GA label | Confidence |
| --- | --- | --- | --- | --- | --- |
| P0 | Discovery & Design | 2027-01-01 to 2027-03-31 | R0 (documents) | 01012027 Foundation, 01042027 Design Freeze | High |
| P1 | Retail | 2026-12-29 to 2027-12-31 | R1 | 01062027 alpha, 01102027 beta, **01012028 GA** (window to 2028-03-01) | Medium |
| P2 | Restaurant | 2028-01-03 to 2028-06-30 | R2 | **01072028 GA** (window to 2028-09-01) | Medium |
| P3 | Hotel & People | 2028-06-01 to 2028-12-31 | R3 | **01012029 GA** (window to 2029-03-01) | Low |
| P4 | Complete | 2029-01-02 to 2029-12-31 | R4 | **01012030 GA** (window to 2030-03-01) | Low |

P0 and P1 overlap since 2026-12-29: development runs while the P0 checkpoints continue; the three months gained are buffer towards the unchanged GA labels. "Window" is the slip buffer: a general-availability label is planned for the first date and may ship any day inside the window without a re-plan. A slip beyond the window triggers a re-baseline recorded as an OD entry.

## 4. Milestones

| ID | Milestone | Phase | Start | Target | Release | Size | Exit gates |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M00 | Product Discovery & Market Validation | P0 | 2027-01-01 | 2027-02-28 | 01012027 | L | G01 G02 G03 G04 |
| M01 | Technology Feasibility & Hardware Benchmarks | P0 | 2027-01-05 | 2027-02-15 | — | M | G06 |
| M02 | PRD & Feature Registry | P0 | 2027-02-01 | 2027-03-10 | — | L | G05 |
| M03 | System Architecture, Data & Security Design | P0 | 2027-02-15 | 2027-03-20 | — | L | G07 G08 |
| M04 | UI/UX & Design System | P0 | 2027-03-01 | 2027-03-31 | 01042027 | L | G09 G10 |
| M05 | Platform Core | P1 | 2026-12-29 | 2027-02-15 | — | L | — |
| M06 | Catalog, Inventory & Labels | P1 | 2026-12-29 | 2027-03-15 | — | L | — |
| M07 | Offline Windows POS, GST Billing & Alpha Pilot | P1 | 2027-02-15 | 2027-06-30 | 01062027 alpha | XL | — |
| M08 | Website Builder, Hosting & Custom Domains | P1 | 2027-06-01 | 2027-08-15 | — | L | — |
| M09 | Online Store & Stock Coordination | P1 | 2027-07-15 | 2027-09-15 | — | L | — |
| M10 | Finance, GST Reports, Purchases & Ledgers | P1 | 2027-08-15 | 2027-10-15 | — | L | — |
| M11 | Retail Beta Pilot & Production Hardening | P1 | 2027-10-01 | 2027-12-31 | 01102027 beta → 01012028 GA | XL | G11 |
| M12 | Restaurant POS, Tables, KOT, KDS & Recipes | P2 | 2028-01-03 | 2028-03-31 | — | XL | — |
| M13 | QR Ordering, Online Food Orders & Aggregator Integration | P2 | 2028-03-01 | 2028-06-30 | 01072028 GA | L | G12 |
| M14 | Hotel PMS & Direct Booking | P3 | 2028-06-01 | 2028-09-30 | — | XL | — |
| M15 | HRMS, Employee Portal & Payroll | P3 | 2028-08-01 | 2028-10-31 | — | L | — |
| M16 | Owner & Inventory Mobile Apps | P3 | 2028-09-01 | 2028-11-30 | 01012029 GA | L | G13 |
| M17 | CRM, Marketing & Loyalty Automation | P4 | 2029-01-02 | 2029-03-31 | — | L | — |
| M18 | Aggregator & OTA Partner Integrations | P4 | 2029-02-01 | 2029-04-30 | — | M | — |
| M19 | AI Business Assistant | P4 | 2029-04-01 | 2029-06-30 | — | L | — |
| M20 | Enterprise, Franchise & Partner Ecosystem | P4 | 2029-06-01 | 2029-09-30 | — | L | — |
| M21 | Public Release, Compliance & Operational Scaling | P4 | 2029-09-01 | 2029-12-31 | 01012030 GA | L | G14 |

Deliverables and exit criteria for each milestone are in `Docs/Plan/milestones.json` and mirrored in the GitHub tracking issues.

```mermaid
gantt
  title Webshopify One — milestone schedule (baseline 01012027)
  dateFormat YYYY-MM-DD
  axisFormat %b %Y
  section P0 Discovery & Design
  M00 Discovery & validation        :m00, 2027-01-01, 2027-02-28
  M01 Tech feasibility & hardware   :m01, 2027-01-05, 2027-02-15
  M02 PRD & feature registry        :m02, 2027-02-01, 2027-03-10
  M03 Architecture, data, security  :m03, 2027-02-15, 2027-03-20
  M04 UI/UX & design system         :m04, 2027-03-01, 2027-03-31
  G10 Development authorisation     :milestone, g10, 2027-03-31, 0d
  section P1 Retail (R1)
  M05 Platform core                 :m05, 2026-12-29, 2027-02-15
  M06 Catalog, inventory, labels    :m06, 2026-12-29, 2027-03-15
  M07 Offline POS, GST, alpha pilot :m07, 2027-02-15, 2027-06-30
  01062027 Retail alpha             :milestone, a1, 2027-06-01, 0d
  M08 Website builder & domains     :m08, 2027-06-01, 2027-08-15
  M09 Online store & stock rules    :m09, 2027-07-15, 2027-09-15
  M10 Finance, GST reports, ledgers :m10, 2027-08-15, 2027-10-15
  M11 Beta pilot & hardening        :m11, 2027-10-01, 2027-12-31
  01012028 Retail GA                :milestone, ga1, 2028-01-01, 0d
  section P2 Restaurant (R2)
  M12 Restaurant POS, KOT, KDS      :m12, 2028-01-03, 2028-03-31
  M13 QR ordering & aggregators     :m13, 2028-03-01, 2028-06-30
  01072028 Restaurant GA            :milestone, ga2, 2028-07-01, 0d
  section P3 Hotel & People (R3)
  M14 Hotel PMS & direct booking    :m14, 2028-06-01, 2028-09-30
  M15 HRMS & payroll                :m15, 2028-08-01, 2028-10-31
  M16 Owner & inventory mobile apps :m16, 2028-09-01, 2028-11-30
  01012029 Hotel GA                 :milestone, ga3, 2029-01-01, 0d
  section P4 Complete (R4)
  M17 CRM, marketing, loyalty       :m17, 2029-01-02, 2029-03-31
  M18 Aggregator & OTA partners     :m18, 2029-02-01, 2029-04-30
  M19 AI business assistant         :m19, 2029-04-01, 2029-06-30
  M20 Enterprise & partners         :m20, 2029-06-01, 2029-09-30
  M21 Public release & scaling      :m21, 2029-09-01, 2029-12-31
  01012030 Complete GA              :milestone, ga4, 2030-01-01, 0d
```

## 5. Approval gates

| Gate | Decision | Milestone | Target | Owner |
| --- | --- | --- | --- | --- |
| G01 | Competitor feature and pricing audit complete | M00 | 2027-01-31 | Founder |
| G02 | Fifty customer interviews complete | M00 | 2027-02-20 | Founder |
| G03 | At least five pilot businesses signed | M00 | 2027-02-28 | Founder |
| G04 | Subscription pricing and support costs validated | M00 | 2027-02-28 | Founder |
| G05 | Product vision and industry editions approved | M02 | 2027-03-10 | Founder |
| G06 | Windows POS and hardware feasibility validated | M01 | 2027-02-15 | Founder |
| G07 | Offline billing and synchronisation design approved | M03 | 2027-03-20 | Founder |
| G08 | GST, privacy and industry compliance validated | M03 | 2027-03-20 | Founder with chartered accountant |
| G09 | Complete feature registry and UI/UX approved | M04 | 2027-03-31 | Founder |
| G10 | Founder approval to begin production development | M04 | 2027-03-31 | Founder |
| G11 | R1 Retail general availability | M11 | 2027-12-31 | Founder |
| G12 | R2 Restaurant general availability | M13 | 2028-06-30 | Founder |
| G13 | R3 Hotel general availability | M16 | 2028-11-30 | Founder |
| G14 | R4 Complete general availability | M21 | 2029-12-31 | Founder |

Gates G01 to G10 are the ten research approval gates from the December 2026 draft; G11 to G14 add a release decision for each train. Criteria for every gate are in `Docs/Plan/milestones.json`.

## 6. Dependencies

- M02 needs interview findings from M00 (at least the first thirty interviews) and the runtime decision from M01.
- M03 needs the M01 sync spike and the frozen R1 scope from M02.
- M04 needs the component list from M02 and the data model from M03.
- M05 started on 2026-12-29 under OD-019; G10 was passed early and G01–G09 remain review checkpoints inside P0.
- M05 also carries the entry site at `one.webshopify.in` and the 5-day demo (OD-022 and OD-023, added 2026-12-30). Paid sign-up with real money needs approved prices and the payment partner (OD-007, OD-009) and completes in M11.
- M06 started early on 2026-12-29 with the catalogue and the stock ledger (WSO-025, WSO-026); its target date is unchanged.
- M05 also carries the deployment: since 2026-12-30 the product runs as one 6DAiNAS-OS tile on the company's server behind the main website's Cloudflare Tunnel and answers at `one.webshopify.in` (OD-008, ADR-013). This replaces rented hosting for the pilot stage; hosting is decided again before general availability (M11).
- M04 design work started early: the design system and the billing-screen concept on 2026-12-29 (WSO-018), and the entry site in the main website's look on 2026-12-30 (OD-027, WSO-031). Its dates are unchanged.
- M07 needs M05 (tenancy, auth) and the catalogue from M06; its alpha pilot needs the signed pilots from G03.
- M08 and M09 need M06 (catalogue) and M07 (stock movements); M09 needs the payment gateway agreement (OD-009).
- M10 needs billing data from M07 and purchase data from M06; its chartered-accountant validation needs the review from G08.
- M12 and M14 reuse the POS, inventory and site platform from R1; they must not fork them.
- M13 and M18 depend on partner access that is secured before build starts (recorded in `Docs/Research`).

## 7. What changed from the 29 December 2026 draft, and why

| # | Draft | This roadmap | Reason |
| --- | --- | --- | --- |
| 1 | GST, purchases and customer ledgers in M10, after billing in M07 | GST invoices, bills of supply, HSN and a basic kadan ledger are part of M07; M10 adds reports, full ledgers and accounting | A shop cannot bill legally without GST handling, and the entry plan promises a kadan ledger |
| 2 | First pilot in M11 after website and e-commerce | Alpha pilot with two to three shops closes M07 in August 2027 | Daily billing feedback must shape the website and store work, not follow it |
| 3 | Electron stated as the choice | Electron is preferred, decision taken in ADR-002 after the M01 benchmark | The draft itself asked for a benchmark before deciding |
| 4 | Supermarkets with multiple counters in the first release | R1 is single counter; multi-counter LAN coordination is R1.1 after GA | Multi-counter offline stock allocation is the hardest sync problem and has no milestone of its own in the draft |
| 5 | ₹299 entry plan stated as a plan | All prices are hypotheses until G04; entry plan margin must be positive in the support-cost model | The draft's own competitor reference prices are near or below ₹299 and support costs were not modelled |
| 6 | Salons, service companies and distributors listed as targets | Marked future editions with no milestone until after R3 | Nothing in the draft schedules them; listing them as targets without a plan misleads customers |
| 7 | Twenty-two milestones without dates | Dated schedule from 01012027 with release labels, buffers and confidence levels | The owner asked for release versions to start from 01012027 |
| 8 | Market and competitor figures stated without dates or sources | Each figure verified, dated and sourced, or marked unverified, in `Docs/Research/Research-Verification-Log.md` | The MSME figures proved exact for 29-12-2026; the myBillBook entry price proved to be stale FAQ text; several vendor prices could not be read at all. Dates and sources make the difference visible |
| 9 | Development after G10 on 2027-03-31 | Development started on 2026-12-29 by OD-019; P1 milestones pulled forward; alpha 01062027, beta 01102027; GA labels unchanged, the gain is buffer | The founder chose to build now rather than wait for field validation; the P0 gates stay as checkpoints and customer validation moves to the alpha pilot |

## 8. Risks and buffers

| Risk | Effect | Mitigation | Buffer |
| --- | --- | --- | --- |
| Team smaller than assumed | P1 stretches past 2027 | Re-baseline at G10 with the real team; protect M07 scope first | GA window to 2028-03-01 |
| Thermal printing in Tamil unreliable on cheap printers | Receipts unreadable, trust lost | Raster fallback proven in M01; tested-printer list given to customers | M01 has two weeks slack before M02 needs it |
| Offline sync defects | Lost or duplicate bills, the worst possible failure | Protocol approved at G07, crash and retry test suite, alpha pilot before beta | Pilot month inside M07 |
| Entry plan unprofitable | Business model fails at scale | G04 support-cost model; onboarding automation in M11 | Pricing re-decided at G11 |
| Partner access for aggregators and OTAs refused | R2 and R4 features blocked | Secure agreements before build; integration partners as fallback | M13 and M18 scoped to what partners allow |
| Regulatory change (GST rates, DPDP rules) | Rework in billing and privacy | Rates and formats versioned and configurable; DPDP core duties start May 2027, inside P0 | Compliance review repeated at each GA gate |
| Windows PCs in shops too weak or on unsupported Windows versions | POS unusable on site | Reference low-end PC in M01; minimum specification published; hardware partners | Hardware guide at alpha |

## 9. Maintaining this roadmap

1. Change dates, deliverables or exit criteria in `Docs/Plan/milestones.json`.
2. Run `node scripts/github/sync-milestones.mjs --dry-run`, review, then run without the flag.
3. Update the tables above and record the reason as an OD entry if a GA window moves.
4. Record milestone completion evidence in `Docs/Project/TEST_LOG.md` and `Docs/Project/DEVELOPMENT_LOG.md` before closing the GitHub milestone.
