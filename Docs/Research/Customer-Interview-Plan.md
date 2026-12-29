# Customer Interview Plan

Status: Draft for founder approval · Owner: Founder · Last updated: 2026-12-29 · Gate: G02 (target 2027-02-20) · Per OD-019 (2026-12-29) not a precondition for development: interviews continue opportunistically and customer evidence may come from the alpha pilot

## 1. Purpose

Replace assumptions about Tamil Nadu small businesses with first-hand evidence before scope is frozen (M02) and pricing is approved (G04). The interviews answer six questions:

1. How do these businesses bill, track stock, manage credit and keep accounts today, and what does it cost them?
2. Which problems do owners feel strongly enough to pay to remove?
3. How often do internet and power problems interrupt billing?
4. What hardware do they own, and what would they buy?
5. Do they want a website or online orders, and what have they tried?
6. What monthly price is acceptable, too cheap to trust, and too expensive?

## 2. Quotas

| Segment | Interviews | Notes |
| --- | --- | --- |
| Maligai kadai (neighbourhood grocery) | 15 | Mix of billing-software users and notebook users |
| Departmental stores and small supermarkets | 10 | At least three with more than one counter |
| Restaurants and cafes | 10 | Include two bakeries or sweet shops |
| Hotels and lodges | 5 | Under 40 rooms; at least two with a restaurant |
| Other retailers (textile, electronics, stationery, hardware) | 5 | — |
| Service businesses (computer service, salon, repair) | 5 | Also potential onboarding partners |
| **Total** | **50** | |

Geography (proposal, OD-017): Chennai 20, Virudhunagar 15, Sivakasi, Madurai and nearby towns 15. Interviewers: `[TBD: names and availability]`.

## 3. Recruitment

- Personal and family networks, existing Webshopify India contacts, local computer service centres, accountants and GST practitioners, POS hardware dealers.
- Ask for 30 to 45 minutes at a quiet time in the shop; observe the counter for ten minutes where permitted.
- No payment for interviews; offer a summary of findings and early access to the pilot.
- Record consent verbally and note it on the form; do not record audio without explicit permission; no photographs of customers.

## 4. Interview guide (Tamil first; English version for reference)

**A. Business profile (5 min)**
- What do you sell, since when, how many staff, how many counters or tables or rooms?
- Typical day: bills per day, peak hours, average bill value (range is fine).
- GST registered? Regular or composition? Who files your returns?

**B. Billing today (10 min)**
- How do you bill now (handwritten, app, desktop software)? Which product? What do you pay per year?
- What do you like about it? What makes you angry about it?
- What happens when the internet goes? How many times a month? For how long? What happens in a power cut?
- Do you print receipts? Which printer? Tamil or English on the receipt?

**C. Stock and purchases (7 min)**
- How do you know when to reorder? How often are you out of a fast-moving item?
- Do you pack loose items (rice, dal, sweets) yourself? Do you label them? What is on the label?
- How do you record supplier bills and dues?

**D. Customers and kadan (5 min)**
- Do you give credit? How many customers? How do you track it? How much is outstanding right now (range)?
- Do you send reminders? How?

**E. Online presence (5 min)**
- Do you have a website or Google listing? Who made it? Does anyone update it?
- Do customers order by WhatsApp or phone? How many a day? Would you take orders from your own website?

**F. Hardware and connectivity (3 min)**
- PC or laptop at the counter? Age, Windows version, RAM if known. Barcode scanner? Weighing scale with cable? Cash drawer?
- Internet type (fibre, mobile hotspot), backup power.

**G. Price (5 min)**
- Show the one-page concept (website + offline billing + stock + kadan + GST reports + owner app).
- At what monthly price would this be so cheap you would doubt it? What price feels fair? At what price would you not consider it? Would you rather pay monthly or yearly?
- What would you need to see before switching from your current method?

**H. Pilot (2 min)**
- Would you try it in your shop for three months with our help? What would make you say yes?

## 5. Data capture

Use the capture sheet template below in a spreadsheet kept outside this repository (it contains personal data). Only aggregated, anonymised results enter `Customer-Interview-Report.md`.

| Field | Values |
| --- | --- |
| Interview ID | `INT-NNN` |
| Segment, town, date, interviewer | — |
| Staff count, counters, bills per day, average bill | numbers or ranges |
| GST status | regular / composition / unregistered |
| Current billing method and product, annual spend | text, ₹ |
| Top three pains (verbatim, translated) | text |
| Outage frequency and duration | per month, minutes |
| Prints receipts, printer model, receipt language | yes/no, text |
| Packs loose goods, labels used | yes/no, text |
| Gives credit, customers on credit, outstanding range | yes/no, number, ₹ |
| Website or listing, online orders per day | yes/no, number |
| Hardware owned | list |
| Price: too cheap, fair, too expensive; monthly or yearly | ₹, ₹, ₹, choice |
| Pilot willingness | yes / maybe / no, condition |

## 6. Analysis

- Tally pains per segment; report the top five per segment with counts.
- Willingness to pay: plot the "too cheap", "fair" and "too expensive" points per segment; the acceptable range is where most "fair" answers fall below most "too expensive" answers. Report medians and ranges, not averages alone.
- Outage frequency supports or weakens the offline-first requirement; report the distribution.
- Hardware inventory feeds `Hardware-Compatibility.md` priorities and the minimum PC specification.
- Pilot candidates: list segment, town and readiness; identities stay outside the repository.

## 7. Timeline

| Week | Activity |
| --- | --- |
| 2027-01-05 to 01-09 | Finalise guide in Tamil, print concept sheet, recruit first 15 |
| 2027-01-12 to 01-30 | Interviews 1 to 25 (Chennai, Virudhunagar) |
| 2027-02-01 to 02-13 | Interviews 26 to 50 (remaining towns), first analysis |
| 2027-02-16 to 02-20 | Report, G02 review |

## 8. Outputs

- `Docs/Research/Customer-Interview-Report.md` (anonymised findings, G02 evidence)
- Inputs to `Docs/Business/Pricing-Strategy.md` v2 (G04) and `Docs/Product/PRD.md` (M02)
- Pilot candidate list held by the owner (G03)
