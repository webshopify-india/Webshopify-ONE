# Retail Business Requirements

Status: Draft v0 (hypotheses from the December 2026 export and verified compliance facts; interview evidence pending G02) · Owner: Founder · Last updated: 2026-12-29

Requirements are numbered `REQ-RET-NNN`. Priority: P0 must, P1 should, P2 could. Source: `Export` (owner's December 2026 research), `Law` (verified in `Compliance-Requirements.md`), `Hardware` (verified in `Hardware-Compatibility.md`), `Interview` (to be confirmed by G02). Release shows where the requirement is met.

## 1. Segments

| Segment | Typical shape | Distinct needs |
| --- | --- | --- |
| Maligai kadai (neighbourhood grocery) | One counter, owner-cashier, loose staples, kadan customers, generic printer or none, mobile hotspot internet | Speed, Tamil, offline, kadan, loose weights, minimal setup |
| Departmental store and small supermarket | One to several counters, MRP goods, batches and expiry, in-house packs, purchases from distributors | Barcodes, labels, batches, purchases, multi-counter (R1.1), promotions (R1.1) |
| Textile, electronics, stationery, hardware | Variants, serial numbers, warranties, quotations, exchanges | Variants in R1; serials, IMEI, warranty in R1.1 |

## 2. Billing

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-001 | Bill by scanning a barcode, pressing a quick key, or typing a Tamil or English name, without using the mouse | P0 | Export, Hardware | R1 |
| REQ-RET-002 | Enter quantity, weight (from scale or typed) and unit per line; sell loose rice, dal, oil by weight or volume | P0 | Export | R1 |
| REQ-RET-003 | Apply item and bill discounts within limits set by the owner; manager approval above limits | P0 | Export | R1 |
| REQ-RET-004 | Hold a bill when a customer steps away and resume it | P0 | Export | R1 |
| REQ-RET-005 | Returns and exchanges with a credit note referencing the original bill | P0 | Export | R1 |
| REQ-RET-006 | Split payment across cash, UPI, card and kadan | P0 | Export | R1 |
| REQ-RET-007 | Issue the legally right document: tax invoice, bill of supply with the composition header, invoice-cum-bill of supply for mixed exempt and taxable B2C bills, or cash memo for unregistered shops | P0 | Law | R1 |
| REQ-RET-008 | Consecutive, unique invoice numbers per counter within sixteen characters, resetting each financial year | P0 | Law | R1 |
| REQ-RET-009 | Prompt for customer name, address and State when a B2C bill reaches ₹50,000 | P0 | Law | R1 |
| REQ-RET-010 | Print HSN digits per the shop's turnover setting; always on B2B bills | P0 | Law | R1 |
| REQ-RET-011 | Print the shop's 14-digit FSSAI number on every sale document when the shop sells food | P0 | Law | R1 |
| REQ-RET-012 | Daily consolidated invoice option for sub-₹200 B2C sales | P2 | Law | R1.1 |
| REQ-RET-013 | Continue billing with no internet for at least seven days; sync without losing or duplicating bills | P0 | Export, Interview | R1 |
| REQ-RET-014 | Bill in under a second per item on a 4 GB Windows PC | P0 | Export | R1 |

## 3. Receipts and documents

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-015 | Receipts on 58 mm and 80 mm thermal printers in Tamil and English, including on budget printers without Tamil fonts | P0 | Export, Hardware | R1 |
| REQ-RET-016 | A4 PDF invoice for B2B customers and a receipt link to share on WhatsApp | P0 | Export | R1 |
| REQ-RET-017 | Open the cash drawer from the printer on cash sales | P1 | Hardware | R1 |
| REQ-RET-018 | Receipt shows UPI QR (static or dynamic) for payment | P1 | Export | R1 |

## 4. Payments

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-019 | Cash with change calculation | P0 | Export | R1 |
| REQ-RET-020 | UPI by dynamic QR per bill with automatic confirmation when online; static QR with a manual confirmation flag when offline; later reconciliation | P0 | Export, Law | R1 |
| REQ-RET-021 | Card payments recorded with the terminal reference | P0 | Export | R1 |
| REQ-RET-022 | Kadan (credit) as a payment mode with limit warnings | P0 | Export | R1 |
| REQ-RET-023 | No UPI surcharge; fee schedules configurable if the MDR regime arrives | P1 | Law | R1 |

## 5. Customers and kadan

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-024 | Customer record by phone and name in Tamil or English | P0 | Export | R1 |
| REQ-RET-025 | Kadan ledger with running balance, receipts, statements; works offline | P0 | Export, Interview | R1 |
| REQ-RET-026 | Reminder message to a customer with the balance by click-to-chat; automated reminders only with consent and usage billing | P1 | Export, Law | R1 (links), R4 (automated) |
| REQ-RET-027 | Purchase history per customer | P1 | Export | R1 |

## 6. Inventory

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-028 | Products with Tamil and English names, categories, MRP, selling price, cost, tax class, HSN | P0 | Export | R1 |
| REQ-RET-029 | Units and conversions for loose goods | P0 | Export | R1 |
| REQ-RET-030 | Manufacturer barcodes and in-store barcodes, including weight-embedded codes from label scales, with a store-configurable scheme | P0 | Export, Hardware | R1 |
| REQ-RET-031 | Read 2D codes (GS1 DataMatrix, QR with Digital Link) and extract GTIN, batch and expiry | P1 | Hardware | R1 |
| REQ-RET-032 | Batches and expiry with warnings at the counter | P1 | Export | R1 |
| REQ-RET-033 | Stock ledger, adjustments, low-stock alerts, stock count | P0 | Export | R1 |
| REQ-RET-034 | Import the existing product list from CSV or Excel | P0 | Export | R1 |
| REQ-RET-035 | Print labels for in-house packs with every Legal Metrology declaration (name, net quantity, MRP inclusive of all taxes, unit sale price, packer, consumer care, month and year) | P0 | Law | R1 |
| REQ-RET-036 | Transfer stock between branches | P1 | Export | R1 |
| REQ-RET-037 | Variants for size and colour | P0 | Export | R1 |
| REQ-RET-038 | Serial numbers, IMEI and warranty tracking | P1 | Export | R1.1 |
| REQ-RET-039 | Record scale verification stamp expiry per scale and alert | P2 | Law | R1.1 |

## 7. Purchases

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-040 | Supplier bills with goods receipt updating stock and cost | P0 | Export | R1 |
| REQ-RET-041 | Purchase returns | P1 | Export | R1 |
| REQ-RET-042 | Supplier dues and payments | P0 | Export | R1 |
| REQ-RET-043 | Purchase orders with approvals | P2 | Export | R1.1 |

## 8. Accounts and GST

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-044 | Day book and registers | P0 | Export | R1 |
| REQ-RET-045 | GSTR-1 tables and GSTR-3B summary exports validated by a chartered accountant | P0 | Export, Law | R1 |
| REQ-RET-046 | Expenses, cash and bank, simple profit and loss | P1 | Export | R1 |
| REQ-RET-047 | Exports for Tally and Excel; accountant login | P0 | Export | R1 |
| REQ-RET-048 | E-invoicing through an IRP or GSP for shops above the threshold | P1 | Law | R1.1 |
| REQ-RET-049 | E-way bill with the Tamil Nadu ₹1 lakh intra-State threshold | P2 | Law | R1.1 |
| REQ-RET-050 | Tax rates maintained by the platform with effective dates | P0 | Law | R1 |

## 9. Website and online store

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-051 | A website from a template on a platform subdomain at signup | P0 | Export | R1 |
| REQ-RET-052 | Connect the shop's own domain with a guided flow and automatic SSL | P0 | Export | R1 |
| REQ-RET-053 | Products and prices on the site from inventory; WhatsApp enquiry | P0 | Export | R1 |
| REQ-RET-054 | Online orders with pickup or local delivery, UPI or cash on delivery | P0 | Export | R1 |
| REQ-RET-055 | Online availability that does not oversell while the counter is offline | P0 | Export | R1 |

## 10. Owner visibility and operations

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-056 | Today's sales, payments mix, low stock and kadan outstanding on the owner's phone | P0 | Export | R1 |
| REQ-RET-057 | Shift open and close with cash reconciliation | P0 | Export | R1 |
| REQ-RET-058 | Cashier PIN and manager approvals with an audit trail | P0 | Export | R1 |
| REQ-RET-059 | Multiple counters coordinating stock and series in one shop | P0 | Export | R1.1 |
| REQ-RET-060 | Promotions: buy X get Y, combo prices | P1 | Export | R1.1 |

## 11. Hardware and environment

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-061 | Work with ESC/POS printers from the tested list, including ₹4–5k generic units | P0 | Hardware | R1 |
| REQ-RET-062 | Work with USB HID and USB-COM scanners, 1D and 2D | P0 | Hardware | R1 |
| REQ-RET-063 | Read weights from RS-232 or USB-serial scales (Essae DS-252 with option) | P1 | Hardware | R1 |
| REQ-RET-064 | Print labels on TSPL, ZPL or Windows-driver label printers | P0 | Hardware | R1 |
| REQ-RET-065 | Run on Windows 10 22H2 (with ESU) and Windows 11 25H2 or later with 4 GB RAM | P0 | Hardware | R1 |

## 12. Language and support

| ID | Requirement | Priority | Source | Release |
| --- | --- | --- | --- | --- |
| REQ-RET-066 | Entire interface, receipts, help and messages in Tamil and English | P0 | Export | R1 |
| REQ-RET-067 | Self-serve setup with a guided wizard; printer test receipt in Tamil | P0 | Export | R1 (M11) |
| REQ-RET-068 | Remote help with the owner's consent | P0 | Export | R1 |

## 13. Questions for interviews (G02)

Outage frequency and duration; share of credit customers and outstanding ranges; current receipt language; printer owned; whether they pack loose goods; interest in a website and online orders; acceptable price points; PC and Windows version.
