# Restaurant Requirements

Status: Draft v0 (hypotheses; interview evidence pending G02; frozen before M12) · Owner: Founder · Last updated: 2026-12-29 · Release: R2 (GA label 01072028)

Requirements are numbered `REQ-RST-NNN`. Sources as in the retail document: `Export`, `Law`, `Hardware`, `Integration` (verified in `Integration-Landscape.md`), `Interview`.

## 1. Segments

| Segment | Shape | Distinct needs |
| --- | --- | --- |
| Mess and small restaurant | One billing counter, parcel-heavy, token numbers, cash and UPI | Fast parcel billing, tokens, KOT to one kitchen |
| Cafe and bakery | Counter sales of packed and fresh items, some tables | Retail-style billing plus KOT for prepared items; packaged goods labels |
| Family restaurant | Tables, captains, several kitchen stations, aggregators | Table map, captain app, KOT routing, KDS, aggregator orders |

## 2. Orders and tables

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-RST-001 | Order types: dine-in, takeaway, parcel, delivery, with token numbers | P0 | Export |
| REQ-RST-002 | Table map with status, merge, split and transfer; reservations | P0 | Export |
| REQ-RST-003 | Captain app on Android tablets for table-side ordering, working on the local network when internet drops | P0 | Export |
| REQ-RST-004 | Modifiers (spice level, portion), courses, notes to kitchen | P0 | Export |
| REQ-RST-005 | Running orders with partial bills and split bills by seat or amount | P0 | Export |

## 3. Kitchen

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-RST-006 | KOT printing to one or more kitchen stations by item category; reprint and void tickets marked clearly | P0 | Export |
| REQ-RST-007 | Impact printers (Epson TM-U220 class) and LAN thermal printers supported in kitchens | P0 | Hardware |
| REQ-RST-008 | Kitchen Display System on web, Android and Windows with ticket timers and bump | P0 | Export |
| REQ-RST-009 | Recipes with ingredients and yields; automatic raw-material consumption on sale; wastage entries | P0 | Export |
| REQ-RST-010 | Food cost per dish and margin reports | P1 | Export |

## 4. Billing and compliance

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-RST-011 | GST for stand-alone restaurants at 5% without input tax credit by default; configurable for other cases with effective dates | P0 | Law |
| REQ-RST-012 | 14-digit FSSAI number on every bill | P0 | Law |
| REQ-RST-013 | Service charge as a clearly shown optional line | P1 | Export |
| REQ-RST-014 | Same document rules as retail (tax invoice or bill of supply, series ≤ 16 characters, B2C ₹50,000 prompt) | P0 | Law |
| REQ-RST-015 | Packaged items sold at the counter follow Legal Metrology label rules; freshly packed food by the restaurant is exempt from the packaged-commodity declarations (Rule 26) | P1 | Law |

## 5. Ordering channels

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-RST-016 | Table QR menu with ordering and UPI payment | P0 | Export |
| REQ-RST-017 | Online food ordering on the restaurant's own website for pickup and delivery | P0 | Export |
| REQ-RST-018 | Aggregator orders (Zomato, Swiggy) received into the same KOT flow through a certified integrator; menu and stock-out sync | P0 | Integration |
| REQ-RST-019 | Direct Zomato developer-platform certification pursued only after ISO 27001:2022, SOC 1 and CERT-In VAPT reports exist | P2 | Integration |

## 6. Operations and reports

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-RST-020 | Shift and day close with cash reconciliation across counters | P0 | Export |
| REQ-RST-021 | Reports: popular dishes, table turnover, sales by channel, food cost | P0 | Export |
| REQ-RST-022 | Staff roles: captain, cashier, kitchen, manager | P0 | Export |
| REQ-RST-023 | Offline operation for billing, KOT and KDS on the local network | P0 | Export |

## 7. Questions for interviews (G02)

Number of tables and kitchen stations; current POS and aggregator volumes; integrator used today and its fee; receipt and KOT printers owned; interest in QR ordering; price acceptance versus the market leader's base plan.
