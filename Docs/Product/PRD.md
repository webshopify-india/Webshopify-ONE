# Product Requirements Document (PRD)

Status: Draft v0 for release 01012027; v1 frozen at M02 (2027-03-10) after interviews · Owner: Founder · Last updated: 2026-12-30

## 1. Purpose

Define what Webshopify One must do for its first release train (R1, Webshopify One Retail, GA label 01012028) and outline R2 to R4, so that design (M04), architecture (M03) and acceptance criteria (`Acceptance-Criteria.md`) share one definition. Scope boundaries are in `Product-Scope.md`; the numbered feature list is in `Feature-Registry.md`; segment detail is in `Docs/Research/*-Requirements.md`.

## 2. Users

| User | Who | Needs most |
| --- | --- | --- |
| Owner | Runs a maligai kadai, departmental store or specialty shop; often also the cashier | Bills fast, kadan in one place, stock that is right, GST handled, a website that brings customers, numbers on the phone |
| Cashier | Staff at the counter, often part-time, Tamil-first | Keyboard speed, no decisions at the counter, clear offline state, easy shift close |
| Manager | Senior staff in a departmental store | Approvals, purchases, stock counts, labels, exceptions |
| Accountant | External, serves many shops | Read-only access, GST tables, Tally or Excel exports, ledgers |
| Shopper | Customer of the shop | Find the shop online, see products and prices, order for pickup or delivery, pay by UPI, get a receipt on WhatsApp |
| Partner | Computer service centre, accountant, hardware dealer | Onboard shops quickly, see their customers' health, earn commission |

## 3. Goals for R1

1. A one-counter shop bills every sale through the POS, online or offline, in Tamil or English, with GST-correct documents, in under a second per item.
2. The owner knows kadan outstanding, stock position and today's sales from a phone without calling the shop.
3. The shop has a website on a platform subdomain within minutes of signup and on its own domain within ten minutes of starting the guide.
4. The accountant files GST from the product's exports without re-entering data.
5. Onboarding a Lite shop takes under one hour of human time; support stays near fifteen minutes per shop per month.
6. Zero lost or duplicated bills across offline periods, crashes and power cuts.
7. A shop owner starts a 5-day demo at `one.webshopify.in` alone, with a mobile number and a shop name, and moves to a paid plan from inside the product (OD-022, OD-023).

Non-goals for R1 are listed in `Product-Scope.md` §1.

## 4. Key journeys

| Journey | Steps | Modules |
| --- | --- | --- |
| Visitor to demo account | Visitor opens `one.webshopify.in` in Tamil or English → starts a 5-day demo → signs in with a one-time code → names the shop → lands on the dashboard, which shows the days left | ADMIN |
| Demo to paid plan | Owner opens the plan page → picks a plan and a period → pays on the gateway's page → the confirmation activates the plan; if the demo had ended, the account was read-only and is restored | ADMIN, PAY |
| Offline sale with kadan | Cashier scans items and weighs rice → applies a kadan payment → bill commits locally with a compliant number → Tamil receipt prints → sync pushes when online → kadan ledger and stock update in the cloud | POS, INV, CRM, SYNC |
| Goods receipt and labels | Manager records a supplier bill → stock rises in the godown → prints 50×25 labels with packaged-commodity fields for in-house 1 kg packs | PURCHASE, INV |
| Shift close | Cashier counts cash → system shows expected versus counted → variance recorded with reason → owner sees it on the phone | POS, ANALYTICS |
| Website and domain | Owner picks a template → products appear from inventory → publishes to the platform subdomain → connects `www.<shop>.in` with the guided flow → SSL active | SITES |
| Online order to pickup | Shopper orders on the site and pays by UPI → gateway webhook verifies → order appears on the POS → stock reserved → shopper collects → order fulfilled | STORE, PAY, POS, INV |
| GST month-end | Accountant opens GSTR-1 tables for the month → exports Excel and JSON → reconciles with bills | FIN |
| Price change while offline | Owner changes MRP in the cloud while a terminal is offline → terminal bills at the old price → variance report lists the difference; no bill is altered | SYNC, ANALYTICS |

## 5. Functional requirements (summary; IDs in the Feature Registry)

| Area | R1 requirement |
| --- | --- |
| Organisation and tax mode | Regular, composition or unregistered with effective dates; branch place of supply; FSSAI number per branch; HSN digit setting by turnover |
| Billing | Barcode-first, quick keys, quantity and weight, item and bill discounts within permission limits, hold and resume, returns and exchanges as credit notes, split payments; document types tax invoice, bill of supply, invoice-cum-bill of supply, cash memo; per-terminal series ≤ 16 characters; B2C ₹50,000 customer-detail prompt |
| Receipts | 58 mm and 80 mm thermal in Tamil and English with raster fallback; A4 PDF; share link for WhatsApp; FSSAI number where applicable |
| Payments | Cash, UPI static (unverified flag) and dynamic QR with webhook verification, card by reference, kadan; reconciliation; configurable fee schedule |
| Kadan and customers | Customer records, credit limit with manager override, ledger entries from bills and receipts, statements, reminder links |
| Inventory | Products, variants, units and conversions, barcodes (EAN, internal, weight-embedded, GS1 2D parsing), batches and expiry, stock ledger, adjustments, counts, low-stock alerts, import, labels with Legal Metrology fields, branch transfer |
| Purchases | Suppliers, purchase bills, goods receipt, returns, supplier ledger |
| Finance | Day book, registers, credit and debit notes, GSTR-1 tables and GSTR-3B summary exports, expenses, cash and bank, simple profit and loss, Tally and Excel exports, accountant role, effective-dated tax table |
| Website and store | Three templates, block editor, pages and blog, SEO basics, platform subdomain, custom domain with automatic SSL, enquiry forms, catalogue sync, cart and checkout, pickup and delivery, online payment and COD, order management, availability rules |
| Owner dashboard | Today's sales, payments mix, top items, low stock, kadan outstanding, online orders; installable PWA |
| Entry site and accounts | Introduction in Tamil and English at `one.webshopify.in`; self-service 5-day demo without payment details; paid plans offered only with an approved price and a payment provider; account states demo, paid, grace and read-only (ADR-011, ADR-012) |
| Platform | Tenant isolation, audit, entitlements, Tamil and English, observability, backups, support tooling, DPDP notices and consent, security review |

## 6. Non-functional requirements

| Attribute | Requirement | Verified by |
| --- | --- | --- |
| POS speed | Barcode lookup p95 ≤ 100 ms; add item p95 ≤ 150 ms; bill save p95 ≤ 500 ms; print dispatch ≤ 1 s; cold start ≤ 5 s on the reference low-end PC | Benchmark plan B1–B5 |
| Offline | Seven days without connectivity; zero lost or duplicate bills in crash and retry tests | B8–B10; sync scenario suite |
| Capacity | 100,000 products per terminal; 10,000-SKU import within the AC target | AC-INV |
| Cloud | API p95 ≤ 300 ms at pilot load; 99.5% monthly availability; RPO 15 minutes; RTO 4 hours | Load test, restore drill |
| Security and privacy | Row-level tenant isolation; OWASP ASVS level 2 controls; DPDP notices, consent records, breach process, one-year logs | Isolation suite, pen test, checklist |
| Accessibility | WCAG 2.1 AA for web; keyboard-only POS; Tamil typography without truncation | Automated and manual checks |
| Compliance | `Docs/Research/Compliance-Requirements.md` §1–4 and §7 for R1 | CA review (G08), AC-FIN |
| Supportability | Remote diagnostics with consent, log upload, device health; help in Tamil and English | M11 |
| Windows support | Windows 10 22H2 with ESU and Windows 11 25H2/26H2; 4 GB RAM minimum | Hardware matrix |

## 7. Release mapping

R1 Retail (01012028) → R1.1 (01032028, multi-counter, e-invoice via GSP, serials) → R2 Restaurant (01072028) → R3 Hotel and People (01012029) → R4 Complete (01012030). Details in `Docs/Plan/Release-Plan.md` and `Product-Scope.md`.

## 8. Assumptions to validate before v1 (M02)

1. Shops accept per-outlet pricing and an annual plan (G02, G04).
2. A kadan ledger and offline billing are the top two switching reasons for maligai kadai (G02).
3. Shop owners can complete domain connection with a guide (M08 usability test).
4. Tamil raster receipts are legible and fast enough on budget printers (M01).
5. Interview evidence on outage frequency supports the seven-day offline target (G02).

## 9. Open questions

| Question | Owner | By |
| --- | --- | --- |
| Does One Lite include the custom domain or only the platform subdomain? | Founder | G04 |
| Should attendance (clock-in) be pulled into R1 for shops that ask for it? | Founder | G05 |
| Which gateway first: Razorpay or PhonePe? | Founder | OD-009: Razorpay for paid sign-up and renewals (2026-12-30) |
| Is a daily consolidated invoice wanted by composition shops? | Founder with CA | G08 |
| Pharmacy exclusion confirmed? | Founder | G05 |
| What happens to an ended demo's data, and after how long? How many grace days does a paid plan have? | Founder | OD-024 |
| When does public sign-up open on `one.webshopify.in`, and for whom? | Founder | OD-025 |
| Privacy notice, terms and refund policy for the entry site | Founder with legal review | OD-026 |
