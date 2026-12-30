# Go-To-Market Strategy

Status: Draft for founder review · Owner: Founder · Last updated: 2026-12-30

## 1. Sequence

| Phase | When | Where | Who | Goal |
| --- | --- | --- | --- | --- |
| Discovery | Jan–Feb 2027 (M00), continuing opportunistically (OD-019) | Chennai, Virudhunagar, Sivakasi, Madurai and nearby towns (OD-017) | Up to 50 interviews across segments | Evidence for scope, pricing and pilots (G02–G04); no longer a precondition for development |
| Alpha | Jun 2027 (M07) | Two to three shops, recruited by walk-in and referral | Maligai kadai and one departmental store | Daily billing on the first POS; ≥ 95% billing share; first customer validation of price and scope |
| Beta | Oct–Dec 2027 (M11) | Ten to fifteen shops in at least two towns | Retail segments | Full product under real load; onboarding automation measured |
| Retail launch | From 01012028 (R1) | Tamil Nadu | Direct plus first partners | First paying cohort; partner programme live |
| Restaurant launch | From 01072028 (R2) | Tamil Nadu cities and towns | Direct plus partners | Restaurants, cafes, bakeries |
| Hotel launch | From 01012029 (R3) | Tamil Nadu tourist and business towns | Partners and direct | Lodges and small hotels |
| India | 2029 onwards (R4) | Other States by language readiness | Partners | Open sign-up |

Self-service sign-up exists from the first version of the entry site at `one.webshopify.in` (OD-022, OD-023): a shop can start a 5-day demo without talking to anyone. When that opens to the public, and whether alpha and beta are by invitation, is OD-025.

## 2. Channels

| Channel | Role | Economics (hypotheses) |
| --- | --- | --- |
| Direct (founder and field person) | Interviews, pilots, first 50 customers, reference shops | Salary cost (OD-006) |
| Local computer service centres | Install PC and printer, onboard, first-line support, resell kits | Recurring commission 20% hypothesis; hardware margin theirs |
| Accountants and GST practitioners | Recommend to clients; use the accountant role and exports | Recurring commission or free accountant seat |
| POS hardware dealers | Bundle the software with printers and scanners | Hardware margin plus referral fee |
| Website and WhatsApp | Self-serve signup from R1 GA with Tamil and English content | Low cost per lead; conversion measured |
| Google Business Profile and local listings | Discovery for "billing software Tamil" and town-level searches | Organic |

Partner terms (commission rate, exclusivity, support duties, training) are OD-007 and OD-012 decisions; the partner portal arrives in R4, with manual tracking before it.

## 3. The seven-step onboarding path (from the draft, kept)

1. Free business assessment (15-minute conversation using the interview guide's sections A, B and G).
2. Business-specific demonstration on a demo shop with the customer's own product names.
3. Trial installation and import of the existing product list (CSV from the old software or a photographed price list).
4. POS hardware configuration (tested-model list, scanner programming sheet, printer test receipt in Tamil).
5. Website publishing and domain connection (guided flow; under ten minutes with the guide, measured in M08).
6. Paid subscription and ongoing support (WhatsApp support in Tamil and English; hours published).
7. Additional modules, counters and branches as the business grows.

Since OD-023 steps 2 and 3 can also be self-service: the shop starts a 5-day demo at `one.webshopify.in` and imports its own product list. The assisted path stays for shops that want it. Step 6 happens on the plan page inside the product once prices and the payment partner are approved (OD-007, OD-009).

Target onboarding effort by R1 GA: under one hour of human time for a Lite shop, under two hours for a Retail store (Pricing-Strategy §4 depends on it).

## 4. Messaging

Headline and pitches in `Market-Pitch.md`. Segment messages lead with the business outcome (bill faster, stop losing kadan, know your stock, be found online) and name the technology only where it builds trust (works offline, Tamil receipts, your own domain). No claims without evidence from `Docs/Project/TEST_LOG.md` or customer permission.

## 5. Sales materials by stage

| Stage | Material |
| --- | --- |
| M00 | One-page concept sheet in Tamil and English (used in interviews); interview guide |
| M04 | Clickable prototype; three website template previews |
| M07 | Alpha demo shop; hardware kit list with indicative prices; printer test receipts |
| M11 | Pricing page with GST shown; tested-model list; help videos in Tamil; onboarding checklist; partner deck |
| R1 GA | Anonymised pilot story with permission; comparison page that states only verified facts |

## 6. Support model

- Channels: WhatsApp (text and voice notes in Tamil and English), phone callback, in-app help, remote diagnostics with consent.
- Hours: `[TBD]`; target first response under 30 minutes in business hours for billing-blocking issues.
- First line by partners where they onboarded the customer; second line by Webshopify.
- Every support contact is tagged by cause; monthly review feeds the product backlog and the support-hour metric that decides pricing.

## 7. Hardware

Webshopify publishes the tested-model list and kit compositions (`Docs/Research/Hardware-Compatibility.md`); partners and dealers sell and install. Customers with existing printers and scanners are supported if the model is on the list, "may work" otherwise, with Tamil receipts guaranteed only on tested models.

## 8. Measures

Interviews completed; pilots signed; billing share in pilots; onboarding hours; support hours per shop; time to published website; paying outlets by town and partner; churn. Targets are fixed at G04 and G11.

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| Partners sell hardware but not the subscription | Commission tied to active subscription months, not sign-ups |
| Shops expect free on-site support | Published support scope; partner first line; remote tools |
| Tamil content quality | Native Tamil reviewer for every customer-facing text |
| Reliance on a few towns | Two towns in beta; third town in the first GA quarter |
