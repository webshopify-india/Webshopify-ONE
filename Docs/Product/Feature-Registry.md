# Feature Registry

Status: Draft v0; frozen for R1 at M02 (2027-03-10) · Owner: Founder · Last updated: 2026-12-30

IDs follow `Docs/CONVENTIONS.md` (`F-<MODULE>-NNN`). Priority: P0 must ship in the named release; P1 should; P2 may slip. Status for all rows is `Planned` until the Development Log records otherwise. Acceptance criteria are in `Acceptance-Criteria.md`.

## ADMIN — One Admin

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-ADMIN-001 | Organisation setup with GST mode (regular, composition, unregistered), GSTIN, State, effective dates | R1 | P0 | AC-ADMIN-001 |
| F-ADMIN-002 | Branches of one shop, in its State and under its GST registration: address, FSSAI number, a bill prefix unlike any other branch's; limits by plan; closing and reopening | R1 | P0 | AC-ADMIN-002, AC-ADMIN-014 |
| F-ADMIN-003 | Users, roles (owner, manager, cashier, accountant), branch scopes enforced on every route kept by branch, permission limits for discounts and voids | R1 | P0 | AC-ADMIN-003, AC-ADMIN-013 |
| F-ADMIN-004 | Terminal registration by one-time code, device keys, channel, remote deactivation | R1 | P0 | AC-SYNC-006 |
| F-ADMIN-005 | Audit log of money, stock, price, user and settings changes with actor, device and reason | R1 | P0 | AC-ADMIN-004 |
| F-ADMIN-006 | Plan entitlements, 5-day demo, grace period, read-only and export-only states | R1 | P0 | AC-ADMIN-005 |
| F-ADMIN-007 | Tamil and English interface per user; organisation default | R1 | P0 | AC-ADMIN-006 |
| F-ADMIN-008 | Settings layers (platform, edition, organisation, branch, terminal) with effective dates | R1 | P1 | — |
| F-ADMIN-009 | Full data export (CSV and JSON) on request. Built in WSO-069 (ADR-045) | R1 | P0 | AC-ADMIN-007 |
| F-ADMIN-010 | Customer anonymisation preserving tax documents (DPDP) | R1 | P0 | AC-ADMIN-008 |
| F-ADMIN-011 | Platform subscription billing: plans, invoices with GST to subscribers, payment, renewals | R1 (M11) | P0 | AC-ADMIN-009 |
| F-ADMIN-012 | Entry site at `one.webshopify.in`: introduction in Tamil and English at their own addresses, plans, account creation and sign-in, with the application under `/app` (OD-022) | R1 (M05) | P0 | AC-ADMIN-010 |
| F-ADMIN-013 | Self-service 5-day demo account: no payment detail, demo limits, days left shown, read-only when it ends, one demo per mobile number (OD-023) | R1 (M05) | P0 | AC-ADMIN-011 |
| F-ADMIN-014 | Paid account: plans and prices as approved data, checkout through the payment provider, a confirmed payment converts the demo, upgrade from inside the product (OD-023; needs OD-007 and OD-009) | R1 (mechanism in M05, the gateway in M11) | P0 | AC-ADMIN-012 |

## POS — One POS

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-POS-001 | Barcode-first billing with local lookup, EAN/UPC, internal codes, GS1 2D parsing | R1 | P0 | AC-POS-001 |
| F-POS-002 | Quick keys for loose and fast-moving items, configurable per terminal. Built in WSO-067 (ADR-043) | R1 | P0 | AC-POS-002 |
| F-POS-003 | Quantity and weight entry with units and conversions; price-per-kg and per-piece | R1 | P0 | AC-POS-003 |
| F-POS-004 | Item and bill discounts within permission limits; manager PIN override. Built in WSO-054 and WSO-055 (ADR-031, ADR-032) | R1 | P0 | AC-POS-004 |
| F-POS-005 | Hold and resume bills. Built in WSO-054 | R1 | P0 | AC-POS-005 |
| F-POS-006 | Returns and exchanges as credit notes referencing the original bill. Built in WSO-057 for bills of the same counter (ADR-034) | R1 | P0 | AC-POS-006 |
| F-POS-007 | Split payments across cash, UPI, card and kadan. Built, kadan in WSO-059 | R1 | P0 | AC-POS-007 |
| F-POS-008 | Document types: tax invoice, bill of supply, invoice-cum-bill of supply, cash memo; mandated texts | R1 | P0 | AC-POS-008 |
| F-POS-009 | Per-terminal, per-type invoice series ≤ 16 characters, financial-year reset, offline allocation | R1 | P0 | AC-POS-009 |
| F-POS-010 | Thermal receipts 58 mm and 80 mm in Tamil and English with raster fallback; cutter and drawer kick | R1 | P0 | AC-POS-010 |
| F-POS-011 | A4 PDF invoice and shareable receipt link (click-to-chat). Built in WSO-061 (ADR-037) | R1 | P0 | AC-POS-011 |
| F-POS-012 | Shift open and close with expected versus counted cash and variance reasons. Built in WSO-056 (ADR-033) | R1 | P0 | AC-POS-012 |
| F-POS-013 | Cashier PIN lock, inactivity lock, manager approvals. Built in WSO-055 (ADR-032) | R1 | P0 | AC-POS-013 |
| F-POS-014 | Offline operation with visible sync state and pending count | R1 | P0 | AC-SYNC-001 |
| F-POS-015 | Weighing scale input over serial with scale identity on the bill | R1 | P1 | AC-POS-014 |
| F-POS-016 | Customer display (serial VFD or second screen) | R1 | P2 | — |
| F-POS-017 | Signed auto-update per channel with rollback | R1 | P0 | AC-POS-015 |
| F-POS-018 | Recovery of an in-progress bill after crash or power cut | R1 | P0 | AC-SYNC-003 |
| F-POS-019 | B2C ₹50,000 customer details prompt (Rule 46(e)) | R1 | P0 | AC-POS-008 |
| F-POS-020 | Daily consolidated invoice for sub-₹200 B2C sales (optional) | R1.1 | P2 | — |
| F-POS-021 | Multi-counter LAN coordination with stock allocation | R1.1 | P0 | — |
| F-POS-022 | Per-terminal hash chain for tamper evidence | R1 | P1 | AC-SYNC-007 |
| F-POS-023 | Restaurant mode (order types, tables, courses, modifiers) | R2 | P0 | — |
| F-POS-024 | Room charge posting from POS to hotel folio | R3 | P0 | — |
| F-POS-025 | Find an item by speaking its name, without internet; a person chooses. First version for tests in WSO-071 (ADR-047) | later | P2 | — |

## INV — One Inventory

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-INV-001 | Products, categories, Tamil and English names, HSN and tax class, images | R1 | P0 | AC-INV-001 |
| F-INV-002 | Variants (size, colour) with SKU and pricing | R1 | P0 | AC-INV-001 |
| F-INV-003 | Units and conversions; loose goods | R1 | P0 | AC-INV-002 |
| F-INV-004 | Barcodes: EAN/UPC, internal Code 128 and EAN-13 restricted-circulation, weight-embedded scheme per store. Built in WSO-042: the shop's own numbers as EAN-13 under 04, weighed barcodes in the shop's layout, one answer to what a scanned code stands for; Code 128 is printed for a barcode that is not a number. Since WSO-046 a label may carry a QR code in the shop's own format instead (ADR-022) | R1 | P0 | AC-INV-003, AC-INV-015, AC-INV-016 |
| F-INV-005 | Batches and expiry with FEFO suggestions, stock by batch, the expiry list and write-off | R1 | P1 | AC-INV-004, AC-INV-011, AC-INV-012 |
| F-INV-006 | Stock ledger, adjustments with reasons, projected stock on terminals | R1 | P0 | AC-INV-005 |
| F-INV-007 | Reorder levels and low-stock alerts | R1 | P0 | AC-INV-006 |
| F-INV-008 | Stock count sessions: counted part by part without seeing the records, differences reviewed and posted once | R1 | P1 | AC-INV-007, AC-INV-013 |
| F-INV-009 | CSV and Excel import with validation and sample catalogues | R1 | P0 | AC-INV-008 |
| F-INV-010 | Label designer and printing (ZPL and Windows driver) with Legal Metrology fields for in-house packs. Built in WSO-042: item labels and weighed labels in two fixed layouts through the printer's driver. Since WSO-044 the pack label with the Legal Metrology declarations, in a fixed layout that follows the size of the pack; a pack of food needs more and waits for OD-032. To come: ZPL and TSPL and the scan test (WSO-045); no free designer yet. Since WSO-046 the person printing chooses a barcode or a QR code | R1 | P0 | AC-INV-009, AC-INV-015, AC-INV-016, AC-INV-018 |
| F-INV-011 | Branch transfer: sent in one step, shown as on the way, received line by line with shortages written off, taken back while on the way, printed as a delivery challan | R1 (Retail plan) | P1 | AC-INV-010, AC-INV-014 |
| F-INV-012 | Serial numbers, IMEI, warranty | R1.1 | P1 | — |
| F-INV-013 | GS1 Digital Link and DataMatrix parsing (GTIN, batch, expiry) | R1 | P1 | AC-POS-001 |
| F-INV-014 | PLU and price push to label-printing scales | R1.x | P2 | — |
| F-INV-015 | Recipes, ingredients, yields, automatic consumption | R2 | P0 | — |

## PURCHASE — One Purchase

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-PUR-001 | Suppliers with GSTIN and terms | R1 | P0 | AC-PUR-001 |
| F-PUR-002 | Purchase bills and goods receipt updating stock and cost | R1 | P0 | AC-PUR-001 |
| F-PUR-003 | Purchase returns | R1 | P1 | AC-PUR-002 |
| F-PUR-004 | Supplier ledger, dues and payments | R1 | P0 | AC-PUR-003 |
| F-PUR-005 | Purchase orders with approvals | R1.1 | P2 | — |
| F-PUR-006 | Cancel a purchase bill entered by mistake and enter it again; correct a supplier's balance with a reason (ADR-015) | R1 | P0 | AC-PUR-004, AC-PUR-005, AC-PUR-006 |

## CRM — One CRM

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-CRM-001 | Customers with phone, GSTIN, address, consent flags. Built in WSO-058 and WSO-059 (ADR-035); the counter keeps no GSTIN | R1 | P0 | AC-CRM-001 |
| F-CRM-002 | Kadan ledger: entries from bills and receipts, balance, statements. Built in WSO-058 and WSO-059 (ADR-035) | R1 | P0 | AC-CRM-002 |
| F-CRM-003 | Reminder links and messages (click-to-chat in R1; automated in R4) | R1 | P1 | AC-CRM-003 |
| F-CRM-004 | Purchase history per customer | R1 | P1 | — |
| F-CRM-005 | Credit limits with manager override, offline warning. Built in WSO-059 (ADR-035) | R1 | P0 | AC-CRM-002 |
| F-CRM-006 | Loyalty points and redemption | R4 | P1 | — |
| F-CRM-007 | Segments and offers | R4 | P1 | — |

## FIN — One Finance

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-FIN-001 | Day book and cash summary. Built in WSO-064 (ADR-040), without balances | R1 | P0 | AC-FIN-001 |
| F-FIN-002 | Sales and purchase registers. Built in WSO-062 and WSO-063 (ADR-038, ADR-039) | R1 | P0 | AC-FIN-001 |
| F-FIN-003 | Credit and debit notes | R1 | P0 | AC-POS-006 |
| F-FIN-004 | GSTR-1 tables (B2B, B2CS, HSN summary) as Excel and JSON. Excel built in WSO-062 (ADR-038); JSON open | R1 | P0 | AC-FIN-002 |
| F-FIN-005 | GSTR-3B summary. Built in WSO-063 (ADR-039) | R1 | P0 | AC-FIN-002 |
| F-FIN-006 | Expenses with categories and attachments. Built in WSO-064 (ADR-040), without attachments | R1 | P1 | AC-FIN-003 |
| F-FIN-007 | Cash and bank accounts | R1 | P1 | AC-FIN-003 |
| F-FIN-008 | Simple profit and loss. Built in WSO-065 (ADR-041) | R1 | P1 | AC-FIN-004 |
| F-FIN-009 | Tally-compatible and Excel exports | R1 | P0 | AC-FIN-005 |
| F-FIN-010 | Accountant read-only role | R1 | P0 | AC-ADMIN-003 |
| F-FIN-011 | E-invoice through an IRP or GSP with IRN and signed QR | R1.1 | P1 | — |
| F-FIN-012 | E-way bill with State thresholds | R1.1 | P2 | — |
| F-FIN-013 | Effective-dated tax rate table with platform updates and organisation overrides | R1 | P0 | AC-FIN-006 |

## SITES — One Sites

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-SITES-001 | Three templates (grocery, general retail, restaurant placeholder) | R1 | P0 | AC-SITES-001 |
| F-SITES-002 | Schema-based block editor with Tamil and English content. One page with fixed parts built in WSO-073 (ADR-049) | R1 | P0 | AC-SITES-002 |
| F-SITES-003 | Pages and blog | R1 | P1 | — |
| F-SITES-004 | SEO basics: titles, descriptions, sitemap, robots, structured data, canonical. Built in WSO-073 | R1 | P0 | AC-SITES-003 |
| F-SITES-005 | Platform subdomain at signup. Built in WSO-073; waits for the domain (OD-011) | R1 | P0 | AC-SITES-004 |
| F-SITES-006 | Custom domain connection with ownership verification and automatic SSL | R1 | P0 | AC-SITES-005 |
| F-SITES-007 | Contact form and WhatsApp enquiry with spam protection | R1 | P0 | AC-SITES-006 |
| F-SITES-008 | Media library with image optimisation. One picture of the shop and up to five for each item built (WSO-075, WSO-078; ADR-051, ADR-054) | R1 | P1 | AC-SITES-001 |
| F-SITES-009 | Publish, preview and rollback | R1 | P1 | — |
| F-SITES-010 | Food ordering templates | R2 | P0 | — |
| F-SITES-011 | Room booking templates and booking engine | R3 | P0 | — |

## STORE — One Store

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-STORE-001 | Catalogue projection from inventory with visibility and online price. Visibility built in WSO-073, at the shop's price | R1 | P0 | AC-STORE-001 |
| F-STORE-002 | Cart and checkout. Without an account or payment, built in WSO-079 (ADR-055) | R1 | P0 | AC-STORE-002 |
| F-STORE-003 | Shopper accounts by phone OTP and guest checkout | R1 | P0 | AC-STORE-002 |
| F-STORE-004 | Store pickup and local delivery with service area and slots. Pickup without slots built in WSO-079 | R1 | P0 | AC-STORE-003 |
| F-STORE-005 | Online payment (UPI and cards) with webhook verification; cash on delivery | R1 | P0 | AC-PAY-003 |
| F-STORE-006 | Order management in admin and POS. In the admin built in WSO-079 | R1 | P0 | AC-STORE-004 |
| F-STORE-007 | Availability rules: safety stock, reservations, stale-data protection | R1 | P0 | AC-STORE-005 |
| F-STORE-008 | Order status notifications (SMS or WhatsApp link) | R1 | P1 | — |
| F-STORE-009 | Google Merchant Center product feed | R1.x | P2 | — |
| F-STORE-010 | Food ordering with kitchen flow | R2 | P0 | — |

## PAY — One Payments

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-PAY-001 | Cash with change and denominations | R1 | P0 | AC-POS-007 |
| F-PAY-002 | UPI static QR with unverified flag and later reconciliation | R1 | P0 | AC-PAY-001 |
| F-PAY-003 | UPI dynamic QR via gateway with webhook verification and status polling | R1 | P0 | AC-PAY-002 |
| F-PAY-004 | Card by reference (external terminal) | R1 | P0 | AC-POS-007 |
| F-PAY-005 | Kadan as a payment mode | R1 | P0 | AC-CRM-002 |
| F-PAY-006 | Settlement reconciliation report | R1 | P1 | AC-PAY-004 |
| F-PAY-007 | Configurable fee schedule (MDR scenarios) | R1 | P2 | — |
| F-PAY-008 | Payment terminal integration (acquirer API) | R1.x | P2 | — |

## ANALYTICS — One Analytics

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-ANA-001 | Owner dashboard: today's sales, payments mix, top items, online orders. Built in WSO-072 (ADR-048), without online orders | R1 | P0 | AC-ANA-001 |
| F-ANA-002 | Low stock and kadan outstanding widgets. Built in WSO-072 | R1 | P0 | AC-ANA-001 |
| F-ANA-003 | Price variance report (offline price differences) | R1 | P1 | AC-SYNC-004 |
| F-ANA-004 | Negative stock exceptions | R1 | P1 | AC-INV-005 |
| F-ANA-005 | Restaurant reports (food cost, popular dishes, table turnover) | R2 | P0 | — |
| F-ANA-006 | Hotel reports (occupancy, ADR, RevPAR) | R3 | P0 | — |

## SYNC and PLATFORM

| ID | Feature | Release | Priority | AC |
| --- | --- | --- | --- | --- |
| F-SYNC-001 | Ordered outbox push in batches with per-event results | R1 | P0 | AC-SYNC-001 |
| F-SYNC-002 | Change-log pull with cursors and snapshot bootstrap | R1 | P0 | AC-SYNC-002 |
| F-SYNC-003 | Idempotency keys and duplicate detection | R1 | P0 | AC-SYNC-001 |
| F-SYNC-004 | Attention queue for rejected events | R1 | P0 | AC-SYNC-005 |
| F-SYNC-005 | Clock skew rules | R1 | P0 | AC-SYNC-008 |
| F-SYNC-006 | Device keys, signed requests, remote deactivation | R1 | P0 | AC-SYNC-006 |
| F-SYNC-007 | Encrypted local backup and terminal replacement | R1 | P0 | AC-SYNC-003 |
| F-PLAT-001 | Monorepo, CI/CD, environments | R1 | P0 | AC-PLAT-001 |
| F-PLAT-002 | Row-level tenant isolation | R1 | P0 | AC-PLAT-002 |
| F-PLAT-003 | Observability and alerts | R1 | P0 | AC-PLAT-003 |
| F-PLAT-004 | Backups with point-in-time recovery and restore drills | R1 | P0 | AC-PLAT-004 |
| F-PLAT-005 | Support tooling: remote diagnostics, log upload, device health | R1 | P0 | AC-PLAT-005 |
| F-PLAT-006 | DPDP notices, consent records, breach export, retention | R1 | P0 | AC-PLAT-006 |
| F-PLAT-007 | Security review and penetration test | R1 | P0 | AC-PLAT-007 |

## MOBILE

| ID | Feature | Release | Priority |
| --- | --- | --- | --- |
| F-MOB-001 | Owner dashboard as installable PWA | R1 | P0 |
| F-MOB-002 | Captain ordering app (Android tablet) | R2 | P0 |
| F-MOB-003 | Kitchen display (web, Android, Windows) | R2 | P0 |
| F-MOB-004 | Owner app in stores (Android, iOS) | R3 | P1 |
| F-MOB-005 | Inventory scanner app | R3 | P1 |
| F-MOB-006 | Employee app | R3 | P1 |
| F-MOB-007 | Customer branded apps (add-on) | R4 | P2 |

## RESTO — One Restaurant (R2)

| ID | Feature | Priority |
| --- | --- | --- |
| F-RESTO-001 | Order types: dine-in, takeaway, parcel, delivery | P0 |
| F-RESTO-002 | Table map, merges, transfers, reservations | P0 |
| F-RESTO-003 | KOT printing to stations including impact printers | P0 |
| F-RESTO-004 | Kitchen Display System | P0 |
| F-RESTO-005 | Modifiers, courses, split bills, service charge | P0 |
| F-RESTO-006 | Table QR menu and ordering with payment | P0 |
| F-RESTO-007 | Online food ordering on the site | P0 |
| F-RESTO-008 | Aggregator order ingestion through an integrator | P0 |
| F-RESTO-009 | Recipe costing and consumption | P0 |
| F-RESTO-010 | Restaurant GST (5% without ITC) and FSSAI on receipts | P0 |

## HOTEL — One Hotel (R3)

| ID | Feature | Priority |
| --- | --- | --- |
| F-HOTEL-001 | Front desk: check-in, check-out, walk-ins, room moves | P0 |
| F-HOTEL-002 | Rooms, room types, availability calendar | P0 |
| F-HOTEL-003 | Rates, seasons, tariffs; GST slab by tariff | P0 |
| F-HOTEL-004 | Reservations with advances | P0 |
| F-HOTEL-005 | Booking engine on the site | P0 |
| F-HOTEL-006 | Guest records with ID capture, retention, Form III export for foreign guests | P0 |
| F-HOTEL-007 | Housekeeping and maintenance status | P1 |
| F-HOTEL-008 | Folio, room charges from restaurant, settlement | P0 |
| F-HOTEL-009 | Reports: occupancy, ADR, RevPAR | P0 |
| F-HOTEL-010 | Channel manager connection | R4 |

## PEOPLE — One People (R3)

| ID | Feature | Priority |
| --- | --- | --- |
| F-PEOPLE-001 | Employees, roles, shifts | P0 |
| F-PEOPLE-002 | Attendance (POS login, mobile check-in) and leave | P0 |
| F-PEOPLE-003 | Salary structures and payslips | P0 |
| F-PEOPLE-004 | EPF, ESI and professional tax with effective-dated parameters, validated by a professional | P0 |
| F-PEOPLE-005 | Employee portal | P1 |
| F-PEOPLE-006 | Sales commissions | P2 |

## MKT, CONNECT, AI (R4)

| ID | Feature | Priority |
| --- | --- | --- |
| F-MKT-001 | WhatsApp campaigns through the Tech Provider route or a BSP with consent and cost visibility | P0 |
| F-MKT-002 | Offers and coupons at POS and online | P0 |
| F-MKT-003 | Loyalty programme | P1 |
| F-MKT-004 | Campaign analytics | P1 |
| F-CONNECT-001 | Public API with keys, scopes, rate limits | P0 |
| F-CONNECT-002 | Webhooks | P0 |
| F-CONNECT-003 | Partner portal | P1 |
| F-AI-001 | Provider-independent gateway with tenant isolation and cost limits | P0 |
| F-AI-002 | Natural-language questions over sales, stock and ledgers in Tamil and English | P0 |
| F-AI-003 | Reorder suggestions and anomaly alerts | P1 |
