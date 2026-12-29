# Product Scope

Status: Draft for founder approval (G05) · Owner: Founder · Last updated: 2026-12-30

This document fixes what each release contains and, as importantly, what it does not. Feature-level detail with IDs lives in `Docs/Product/Feature-Registry.md`; requirements by business type live in `Docs/Research/*-Requirements.md`.

## 1. Scope by release

### R1 — Webshopify One Retail (GA label 01012028)

Target customer: maligai kadai, small and mid-size departmental stores and specialty retail (textile, electronics, stationery, pharmacy excluded) with **one billing counter**, one or a few branches, in Tamil Nadu.

In scope:

| Module | R1 scope |
| --- | --- |
| ADMIN | Organisation, branches (Lite: 1, Retail: up to 3), users and roles (owner, manager, cashier, accountant), audit log, subscription and plan entitlements, Tamil and English interface; the entry site at `one.webshopify.in` with a self-service 5-day demo and paid accounts (OD-022, OD-023) |
| POS | Windows desktop app, barcode-first billing, quick keys, quantity and weight entry, item and bill discounts, hold and resume, returns and exchanges, split payments, GST tax invoice, bill of supply and invoice-cum-bill of supply, cash memo for unregistered shops, HSN, tax-inclusive pricing, FSSAI number on food-business receipts, 58 mm and 80 mm receipts in Tamil and English, A4 PDF, cash shift open and close with reconciliation, cashier PIN and manager approvals, offline operation for at least seven days with automatic sync, weighing-scale input, optional customer display, auto-update |
| INV | Products, categories, variants, units and conversions, loose and packed goods, manufacturer barcodes, internal Code 128 and QR labels, weight-embedded barcodes, batches and expiry, stock ledger, adjustments, low-stock alerts, stock count, CSV and Excel import, label printing with packaged-commodity fields, branch transfer (Retail plan) |
| PURCHASE | Suppliers, purchase bills, goods receipt, purchase returns, supplier dues and payments |
| CRM | Customers, kadan (credit) ledger with receipts, statements and reminders, purchase history, invoice sharing by WhatsApp link |
| FIN | Day book, sales and purchase registers, credit and debit notes, GST summaries (GSTR-1 tables and GSTR-3B summary as Excel and JSON), expenses, cash and bank, simple profit and loss, Tally-compatible and Excel exports, accountant read-only access |
| SITES | Template website (three templates), pages and blog, contact and WhatsApp enquiry, SEO basics, platform subdomain, custom domain with automatic SSL |
| STORE | Online catalogue from inventory, cart and checkout, phone-OTP customer accounts, store pickup and local delivery, cash on delivery, online payment with gateway confirmation, order management, stock availability rules |
| PAY | Cash, UPI static and dynamic QR with gateway confirmation, card through an external terminal, kadan; settlement reconciliation report |
| ANALYTICS | Owner dashboard: today's sales, payments mix, top items, low stock, kadan outstanding, online orders; installable as a PWA on Android and iOS |
| PLATFORM | India-region hosting, backups with tested restore, observability, support tooling (remote diagnostics, log upload), DPDP notices and consent records, security review |

Out of scope for R1 (explicit):

- Multiple billing counters coordinating offline on a LAN (R1.1)
- E-invoicing through a GSP and e-way bills unless a pilot customer needs them (R1.1)
- Serial numbers, IMEI and warranty tracking (R1.1)
- Restaurant and hotel modules (R2, R3)
- Payroll, attendance and the employee portal (R3)
- Loyalty points, segments and WhatsApp campaigns through the Business Platform (R4); R1 uses click-to-chat links only
- Native mobile apps in stores (R3); R1 ships the owner dashboard as a PWA
- Marketplace and aggregator integrations, ONDC (R2 and R4)
- AI assistant (R4)
- Public API and webhooks (R4); R1 provides exports
- Pharmacy-specific compliance (not planned)
- Hardware sales, financing or repair (partners)
- Custom development for individual customers

### R1.1 — Retail 1.1 (planned label 01032028)

Multi-counter LAN coordination with cloud sync, e-invoice through a GSP, e-way bill if demanded, serial numbers, IMEI and warranty, purchase orders with approvals, supermarket promotions (buy X get Y, combo prices).

### R2 — Webshopify One Restaurant (GA label 01072028)

Restaurant POS mode (dine-in, takeaway, parcel, delivery), table map and floor management, captain app on Android tablets, KOT printing to kitchen stations, kitchen display on web, Android and Windows, recipes with automatic ingredient consumption and food costing, split bills and service charge, FSSAI number on receipts, table QR menu and ordering with payment, online food ordering on the business website, aggregator order ingestion through a certified integration partner, restaurant reports.

Out of scope for R2: hotel modules, payroll, loyalty, direct aggregator APIs without partner access, delivery fleet management.

### R3 — Webshopify One Hotel (GA label 01012029)

Front desk (check-in, check-out, walk-ins, room moves, folios), rooms and rates with seasons, reservations with advances, booking engine on the business website, guest records with ID capture and retention rules, Form C export for foreign guests, housekeeping and maintenance status, restaurant charges posted to rooms, occupancy, ADR and RevPAR reports. HRMS: employees, shifts, attendance, leave, salary structures and payslips with EPF, ESI and professional tax calculations validated by a payroll professional, employee portal, sales commissions. Mobile: owner app and employee app in stores, inventory scanner app.

Out of scope for R3: OTA channel manager connection (R4), revenue management, large-hotel features (banquets, spa, multi-property consolidation beyond basic).

### R4 — Webshopify One Complete (GA label 01012030)

CRM segments, offers and coupons, loyalty points, WhatsApp Business Platform campaigns through a partner with consent and cost controls; hotel OTA connection through a channel manager, expanded aggregator features, ONDC seller participation if validated, Google Business Profile and Merchant Center sync; AI assistant over the business's own data with per-tenant isolation; central catalogue and pricing with branch overrides, franchise controls, public API and webhooks, partner portal; operational scaling for open sign-up across India.

## 2. Module availability matrix

| Module | R1 | R1.1 | R2 | R3 | R4 |
| --- | --- | --- | --- | --- | --- |
| ADMIN | Core | Branch limits raised | Restaurant roles | Hotel and HR roles | Franchise, partner portal |
| POS | Single counter | Multi-counter | Restaurant mode | Room posting | Enterprise pricing rules |
| INV | Full retail | Serial, IMEI, warranty | Recipes, raw materials | Linen and amenities (basic) | Central catalogue |
| PURCHASE | Basic | Purchase orders, approvals | Kitchen purchasing | Hotel purchasing | Consolidated |
| FIN | Reports, ledgers, exports | E-invoice, e-way bill | Restaurant GST | Hotel billing | Deeper accounting |
| CRM | Customers, kadan | — | Guest history | Guest profiles | Segments, loyalty |
| SITES | Templates, domains | — | Food ordering templates | Booking templates | More templates |
| STORE | Pickup, delivery, payment | Promotions | Food ordering | Room booking | Marketplace sync |
| PAY | UPI, card, cash, kadan | — | Table payments | Advances, folios | Partner payouts |
| RESTO | — | — | Full | Room charges | Aggregator depth |
| HOTEL | — | — | — | Full PMS | Channel manager |
| PEOPLE | — | — | — | Attendance, leave, payroll | — |
| MKT | WhatsApp share links | — | Offers (basic) | — | Campaigns, loyalty |
| ANALYTICS | Owner dashboard | — | Restaurant reports | Hotel reports | Cross-branch |
| CONNECT | Exports | — | — | — | Public API, webhooks |
| AI | — | — | — | — | Assistant |
| MOBILE | Owner PWA | — | Captain app, KDS | Owner, employee, scanner apps | Customer branded apps (add-on) |

## 3. Editions and plans (hypotheses until G04)

| Edition | Modules included | Add-ons |
| --- | --- | --- |
| One Lite | POS (one counter), INV basic, CRM kadan, basic webpage | Extra counter, custom domain |
| One Retail | Full R1 | Extra counters and branches, premium website design, branded app |
| One Restaurant | R2 on top of Retail core | Extra kitchen stations, aggregator integration, branded app |
| One Hotel | R3 PMS with Restaurant | Channel manager, extra properties |

Every edition is tried through the same free 5-day demo, started by the shop itself at `one.webshopify.in` (OD-023). A new account is a demo with Retail-level limits; a confirmed payment turns it into the chosen plan. Which editions the demo shows once Restaurant and Hotel exist is decided with those releases.

Prices are hypotheses in `Docs/Business/Pricing-Strategy.md` until the Owner-Decision-Register records approval. Hardware, domain registration, payment gateway charges, messaging charges and GST are priced separately from the subscription.

## 4. Assumptions and constraints

- Minimum POS hardware: a Windows 10 22H2 or Windows 11 PC with 4 GB RAM and an SSD is the reference; the final minimum is set after M01. Windows 10 left Microsoft support in October 2025; the support policy for shops still on it is OD-016.
- Internet: shops may be offline for hours or days; every POS function needed to bill and print works offline. Online payments, website orders and reports need connectivity.
- Printers: a tested-printer list is published; untested printers are "may work" and unsupported for Tamil receipts.
- Languages: Tamil and English in R1; other Indian languages follow demand and are localisation work, not new features.
- Data residency: hosting in an India region (OD-008).
- Tax rules: configurable, versioned by effective date, never hard-coded.

## 5. Non-goals for the foreseeable future

Certified GST filing from inside the product, hardware manufacturing or resale, bespoke software projects, pharmacy and alcohol-licence compliance, large-enterprise ERP replacement.
