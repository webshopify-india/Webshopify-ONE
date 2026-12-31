# Acceptance Criteria

Status: Draft v0; v1 frozen at M02 · Owner: Founder · Last updated: 2026-12-30

Each criterion is testable and names its evidence. Performance figures are targets until `Docs/Project/TEST_LOG.md` records a measurement on the reference hardware defined in `Docs/Research/Technology-Benchmark-Plan.md` §4.

## ADMIN

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-ADMIN-001 | Switching an organisation's GST mode with an effective date changes the document type issued by every terminal from that date without a POS update; documents before the date are unchanged | Integration test; manual check on a terminal |
| AC-ADMIN-002 | A branch cannot be created beyond the plan limit; a branch with an FSSAI number prints it on every sale document; a 13- or 15-digit FSSAI value is rejected | Unit and e2e tests |
| AC-ADMIN-003 | A cashier cannot void a bill, exceed the discount limit, or view reports; an accountant cannot change any record; every denial is logged | Permission test matrix |
| AC-ADMIN-004 | Every write to bills, payments, stock, prices, users and settings produces an audit row with actor, device, before and after values and reason where required; audit rows cannot be edited or deleted by any API | Integration test; database privilege check |
| AC-ADMIN-005 | A lapsed subscription moves to read-only after the grace period while POS billing continues for the configured number of days; export remains available | Scenario test |
| AC-ADMIN-006 | Every screen, receipt and message renders fully in Tamil and in English with no truncated strings at 1366×768 | Visual regression; Tamil reviewer sign-off |
| AC-ADMIN-007 | A full export produces CSV and JSON for every tenant table within 30 minutes for a tenant with 100,000 bills, delivered by signed URL | Job test on staging |
| AC-ADMIN-008 | Anonymising a customer removes name, phone and address from the customer record and reminders while every bill snapshot and ledger entry stays intact and reconciles | Integration test |
| AC-ADMIN-009 | A subscriber receives a GST invoice for the platform fee with GSTIN, HSN/SAC and tax breakup; renewals and failed payments follow the grace rules | E2e test |
| AC-ADMIN-010 | `one.webshopify.in` serves the introduction in English at `/` and in Tamil at `/ta`, each with one main heading, its own title and description, a canonical address and links naming the other language; a first visit from a Tamil browser lands on `/ta`; the application's pages are not offered to search engines; a signed-in visitor reaches the dashboard in one step | Browser suite in both languages; page source check |
| AC-ADMIN-011 | A visitor creates a demo account with a mobile number and a shop name and no payment detail; the dashboard shows five days left; when the demo ends every change is refused with a clear message while sign-in and viewing keep working; the same mobile number cannot start a second demo | API scenario test; browser suite |
| AC-ADMIN-012 | A paid plan is offered only when it is published, has an approved price in force and a payment provider is configured; a confirmed payment activates the plan once, even if the confirmation arrives twice, and restores an account whose demo had ended; a failed payment leaves the demo as it was; the API receives no card or UPI detail | API scenario test with the test provider; gateway sandbox tests after OD-009 |
| AC-ADMIN-013 | A person whose access lists branches reads and changes the stock, counts, purchase bills and counters of those branches only, on every screen and through the API; a registered counter acts at its own branch; nobody gives or changes access wider than their own; a person who works at one open branch is shown no choice of branch (ADR-019) | API scenario test through every route kept by branch; browser suite |
| AC-ADMIN-014 | Two branches of a shop never have bill prefixes that read alike (the same, or one the beginning of the other), whoever writes them; a branch is in the shop's own State; a branch is never deleted; it is closed only when it holds no stock, no open count and no working counter and is not the last open branch, and takes no new entry while it is closed (ADR-019) | API scenario test; database baseline (SB-04, SB-40); browser suite |

## POS

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-POS-001 | Scanning any of 100 test barcodes (EAN-13, UPC-A, internal Code 128, weight-embedded EAN-13, GS1 DataMatrix, QR with Digital Link) adds the right item with the right quantity, weight or batch; p95 keypress-to-row ≤ 100 ms on the low-end PC | Benchmark B2, B12 |
| AC-POS-002 | A quick key adds a loose item and opens the weight or quantity prompt in one keystroke; layouts are editable per terminal without a release | Manual test |
| AC-POS-003 | 1.250 kg of an item priced per kg bills to the paise with the configured rounding; unit conversions (g to kg, piece to dozen) are exact | Unit tests |
| AC-POS-004 | A discount above the cashier's limit requires a manager PIN; the override is recorded with both identities | E2e test |
| AC-POS-005 | A held bill survives application restart and is restored with its lines and customer | Crash test |
| AC-POS-006 | A return produces a credit note referencing the original bill, reverses stock and ledger entries, and never modifies the original bill | Integration test |
| AC-POS-007 | A bill of ₹1,000 paid ₹400 cash, ₹300 UPI and ₹300 kadan records three payment rows; totals reconcile in the shift report and the ledger | Integration test |
| AC-POS-008 | A composition organisation's bill prints "composition taxable person, not eligible to collect tax on supplies" and no tax lines; a regular organisation's mixed exempt and taxable B2C bill prints as an invoice-cum-bill of supply; a B2C bill reaching ₹50,000 taxable value cannot be completed without customer name, address and State | Document snapshot tests; CA review |
| AC-POS-009 | Numbers are consecutive within each terminal and type series, never exceed 16 characters, reset on 1 April by bill date, and remain unique across terminals; a cloned database is detected on sync | Unit and sync tests |
| AC-POS-010 | Tamil and English receipts print legibly on every printer marked Supported; print dispatch ≤ 1 s; drawer opens on cash bills; 58 mm and 80 mm templates fit without clipping | Benchmark B5, B11, B15 |
| AC-POS-011 | The A4 PDF matches the receipt totals; the share link opens the receipt without login and expires per policy | E2e test |
| AC-POS-012 | Shift close computes expected cash from opening float plus cash payments minus cash movements; variance requires a reason; the report appears on the owner dashboard after sync | Integration test |
| AC-POS-013 | Five wrong PINs lock the terminal for the configured period; inactivity locks the screen; the device credential is never exposed to the cashier | Security test |
| AC-POS-014 | Weight from a connected scale appears within 1 s and cannot be edited after capture; the bill stores the scale identity | Benchmark B13 |
| AC-POS-015 | An update downloads in the background, installs at shift close or next start, verifies the signature, and rolls back on failure; terminals on a channel receive only that channel's releases | Update test on staging channel |
| AC-POS-016 | No line of a bill is sold above the item's MRP, or above the MRP of its batch where the batch has one: not by a typed price, a changed price or a label scanned at the counter. The counter says why and takes no money for it. Goods without an MRP are not held to one (Packaged Commodities Rules, rule 18(2)) | Integration test; e2e test |
| AC-POS-017 | The owner, the manager for their branches and the accountant see a day's bills with its sums by way of payment, and each bill as it was printed; a cashier does not. The page says which bills were not taken and why, and which counter has not been heard from, so that a sum that may lack bills is never shown as complete. A bill cannot be changed there | API suite; browser suite in both languages |

## SYNC

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-SYNC-001 | After 7 simulated days offline and reconnection, the cloud holds exactly the committed bills: zero missing, zero duplicates, in 5,000-event replay with random retries and timeouts | Benchmark B8, B10; property tests |
| AC-SYNC-002 | A catalogue change in the cloud reaches an online terminal within 60 seconds; a terminal bootstrapping with 100,000 products completes the snapshot within 10 minutes on the low-end PC | Integration test |
| AC-SYNC-003 | Killing the process or cutting power during save in 20 trials each leaves either a complete bill or no bill; an in-progress bill is offered for recovery; a terminal rebuilt from the encrypted local backup recovers all unsynced bills | Benchmark B9 |
| AC-SYNC-004 | A price changed in the cloud while a terminal is offline does not alter the terminal's bills; the variance report lists each affected line | Scenario F4 |
| AC-SYNC-005 | A rejected event appears in the attention queue with a readable reason; events that do not depend on it continue to apply | Scenario F11 |
| AC-SYNC-006 | A deactivated terminal cannot push or pull, shows a locked screen, and keeps its unsynced data for recovery; its requests are rejected by signature | Security test |
| AC-SYNC-007 | Each bill's hash links to the previous bill on the terminal; the cloud flags a broken chain within one sync | Integration test |
| AC-SYNC-008 | Skew over 24 hours blocks new bills until a manager confirms the date; bills carry both local and server timestamps | Scenario F7 |

## INV and PURCHASE

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-INV-001 | Products and variants import, edit and sync with Tamil and English names; a variant without a barcode is sellable by search within 2 keystrokes of Tamil or English | E2e test |
| AC-INV-002 | Loose items sell by weight with projected stock in the base unit; conversions never lose precision beyond three decimals | Unit tests |
| AC-INV-003 | The in-store barcode scheme is configurable (prefix, item reference length, weight or price mode, check digit); generated codes scan correctly on two scanner models; no `890` prefix can be generated without a GS1 licence flag | Benchmark B14. Since WSO-042 the scheme and the ban on `890` are covered by unit and integration tests and by baseline SB-42 (there is no licence flag: nothing under `890` is ever made, ADR-021); the scan on two scanner models waits for WSO-045 |
| AC-INV-004 | Expired batches are flagged at the counter; FEFO suggests the earliest expiry | Integration test |
| AC-INV-005 | Every stock change is a ledger row with reason and reference; negative stock produces an exception on the dashboard; blocking mode prevents the sale | Integration test |
| AC-INV-006 | An item at or below its reorder level appears in the low-stock list within one refresh cycle after sync | Integration test |
| AC-INV-007 | A stock count posts variances as adjustments with the count as reference | Integration test |
| AC-INV-008 | A 10,000-SKU CSV imports with validation errors listed by row in under 5 minutes; a corrected re-import updates rather than duplicates | Job test |
| AC-INV-009 | An in-house pack label contains every mandatory field from `Compliance-Requirements.md` §4.2 and scans on two scanner models; the designer refuses to print a template missing a mandatory field | Template tests; Legal Metrology checklist |
| AC-INV-010 | A transfer decreases stock at the source and increases it at the destination only on receipt; in-transit quantity is visible | Integration test |
| AC-INV-011 | Stock by batch always adds up: a batch's figure equals the sum of its ledger rows, and the batches of an item together with its stock without a batch equal the item's on-hand. An item kept by batch takes no purchase and no stock entry that does not name its batch. A batch cannot be put on another item or another shop's item (ADR-017) | Integration test |
| AC-INV-013 | A stock count stays right while the shop goes on: each part is counted against what the records said at that moment, and goods that come or go before the count is posted are neither lost nor doubled. A figure corrected by hand after it was counted has to be counted again. Whoever counts is not shown the records. A count is posted once, by someone who answers for stock, and cannot be changed afterwards (ADR-018) | Integration test; e2e test |
| AC-INV-014 | What was short of a transfer on arrival is written off at the receiving branch in the same step, with a reason, so that a transfer never makes stock appear or vanish without a ledger row; a transfer on its way can be taken back by the branch that sent it, and not after it is received; whoever sends or takes back works at the source and whoever receives works at the destination; a transfer carries a number of at most sixteen characters and prints as a delivery challan (ADR-020) | Integration test; e2e test; `check-figures` in CI |
| AC-INV-015 | A scanned code means one thing: a barcode an item holds comes first, then one of the shop's weight or price barcodes, then a SKU; a weighed barcode whose verifier digit does not agree is refused and never looked up as something else; a weight finer than the item is sold in is refused, not rounded; an item is given a number once, and no number is given twice, also when two people ask at the same moment; every barcode on a printed label reads back as the code it was printed for (ADR-021) | Unit tests with an independent decoder; integration test; e2e test |
| AC-INV-016 | A label carries a barcode or a QR code, as the person printing chooses. The QR code of an item label says the item's own code and reads as its barcode would; an item without a barcode is labelled by its SKU. The QR code of a weighed label says the item, the weight and the price, and needs no scale code and no layout set up. A scan of it answers with that item, quantity and price, and with what the quantity costs today; a text that starts as a label and does not hold together is refused (ADR-022) | Unit tests with an independent decoder and against the standard's tables; integration test; e2e test |
| AC-INV-017 | The QR label of an item kept by batch can name a batch: the batches offered are the item's at the branch being worked in whose stock is not nought, first-expiring first, with the first that is not past its date proposed; the label says the expiry date and the batch number in words, and its QR code carries both; a scan answers with them; by barcode no batch is carried and the page says so (ADR-022) | E2e test with an independent decoder; integration test of the scan |
| AC-INV-018 | A pack label is whole or not printed. It says the name, the net quantity (grams below one kilogram and kilograms from there, likewise for volume and length; a whole number and a word for what is sold by number), the MRP inclusive of all taxes, the unit sale price unless it equals the price of the pack, the month and year of manufacture, the packer with a complete address and the consumer care name, telephone number and e-mail address; a maker and a best-before date where given. Every word of a declaration is in English capitals, and every letter and numeral is at least as high as the Rules ask for the size of the pack and no narrower than a third of its height; around the net quantity nothing is printed, above and below for the height of its numerals and to the left and right for twice that. A code on the label tells the counter how much of the item the pack is: that is proposed where it follows from the net quantity, asked where it does not, shown in words, and an item's own barcode is refused on a pack that is not exactly one of the item. A name or an address with no English in it, a month not yet come, a date already past, a count that is not whole, or more than the label's paper holds: each is said and nothing is printed. Only the owner says who packs; without that no pack label is drawn. The page says that the label is not enough for a pack of food (ADR-023) | Unit tests; integration test of the setting; e2e test that measures the letters and the free space in pixels and reads the codes back with an independent decoder |
| AC-INV-019 | A selling price above the item's MRP cannot be stored: not typed, not changed, not imported. A file that says no MRP is held against the MRP the item has, in the check before the import and in the import itself; one such row and nothing of the file is written. Exactly the MRP is allowed; items without an MRP have no limit. An import row finds an item only by the SKU as written (small or capital letters alike) or by its barcode | Unit tests; integration test; e2e test |
| AC-INV-020 | What an item cost, and any value worked out from it, leaves the API only for the owner, the manager and the accountant (`catalogue.cost.view`). A cashier, other staff and a counter device get none, on any road of the catalogue and of stock; their screens show no such column. They still see stock, dates, transfers and selling prices | Integration test that walks every road; e2e test |
| AC-INV-012 | Batches that show stock and are past their expiry date, or within the shop's number of days of it, are listed earliest first with their value at cost; a batch past its date is written off in one entry that names it and stays in the ledger; the same write-off sent by two people at the same moment is applied once | Integration test; e2e test |
| AC-PUR-001 | A purchase bill with goods receipt updates stock, batch and cost price and posts to the supplier ledger | Integration test |
| AC-PUR-002 | A purchase return reverses stock and posts a ledger entry referencing the bill | Integration test |
| AC-PUR-003 | Supplier dues equal bills minus payments and returns at any time | Property test |
| AC-PUR-004 | A purchase bill entered by mistake is cancelled with a reason, never edited: stock, cost price and supplier dues return to what they were, the bill stays readable, and its number can be entered again (ADR-015) | Integration test |
| AC-PUR-005 | A supplier's balance is corrected only by a ledger entry of its own with a reason, by the owner; the application cannot change or delete a purchase document or a ledger row | Integration test |
| AC-PUR-006 | Two people saving at the same moment cannot enter one bill twice, return more than was bought, or lose an entry to a deadlock | Integration test |

## CRM

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-CRM-001 | A customer is found by phone or name in Tamil or English within 2 keystrokes at the counter; consent flags are shown | E2e test |
| AC-CRM-002 | Kadan balance equals sales on credit minus receipts plus adjustments; a sale over the limit warns offline and requires a manager PIN; statements match the ledger | Property and scenario tests |
| AC-CRM-003 | A reminder opens a prefilled click-to-chat message with the balance in the customer's language; no automated message is sent without consent | E2e test |

## FIN

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-FIN-001 | Day book totals equal the sum of bills, payments and expenses for the day across all terminals, including bills synced late | Reconciliation test |
| AC-FIN-002 | GSTR-1 B2B, B2CS and HSN summary tables and the GSTR-3B summary for a month reconcile to the bill snapshots and match a chartered accountant's independent computation on the sample data set | CA validation recorded in TEST_LOG |
| AC-FIN-003 | Expenses and bank entries appear in the cash summary and profit and loss on the correct date | Integration test |
| AC-FIN-004 | Simple profit and loss equals sales minus cost of goods (from purchase costs) minus expenses for the period | Property test |
| AC-FIN-005 | Exports open in Excel and import into Tally without manual edits on the sample set | Manual test with an accountant |
| AC-FIN-006 | A new tax rate row with an effective date applies to bills dated on or after it on terminals and in the cloud without a code release; historic documents keep their rates | Scenario test |

## SITES and STORE

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-SITES-001 | A template site with 50 products scores at least 90 for performance and SEO in Lighthouse on mobile | Lighthouse CI |
| AC-SITES-002 | A shop owner edits a page in Tamil and English and publishes within the usability session without help after the guide | Usability test |
| AC-SITES-003 | Every published page has unique title and description, canonical URL, sitemap entry and valid structured data | Automated checks |
| AC-SITES-004 | The platform subdomain is live with HTTPS within 60 seconds of signup | E2e test |
| AC-SITES-005 | A custom domain becomes active with a valid certificate after the two records are added; a shop owner completes the flow in under ten minutes with the guide in an observed session; a hostname claimed by another organisation is refused | E2e test on a real domain; usability session |
| AC-SITES-006 | Form submissions reach the enquiry inbox; a spam run of 1,000 submissions produces zero notifications | Load test |
| AC-STORE-001 | Products marked online appear with the online price within 60 seconds of a change; hidden products return 404 | Integration test |
| AC-STORE-002 | A shopper completes checkout by OTP in under 2 minutes on a mid-range Android phone over a 4G connection | Usability test |
| AC-STORE-003 | Orders outside the service area are refused with a clear message; slots respect capacity | E2e test |
| AC-STORE-004 | An online order appears on the POS and admin within 60 seconds; status changes propagate to the shopper | Integration test |
| AC-STORE-005 | Safety stock and reservations prevent oversell in the concurrent-order test; an unpaid order releases its reservation on expiry | Concurrency test |

## PAY

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-PAY-001 | A static-QR UPI payment is recorded as unverified, shown on the bill and the shift report, and can be marked verified from the reconciliation screen with a reference | E2e test |
| AC-PAY-002 | A dynamic QR payment is marked verified only on a signature-valid webhook or status check with matching amount and reference; a replayed webhook changes nothing; an expired QR is closed locally | Integration tests with gateway sandbox |
| AC-PAY-003 | Online checkout payments follow AC-PAY-002; refunds require manager permission and are logged | Sandbox tests |
| AC-PAY-004 | The settlement report matches gateway settlements to payments and lists unmatched items | Job test |

## ANALYTICS and PLATFORM

| ID | Criterion | Evidence |
| --- | --- | --- |
| AC-ANA-001 | The owner dashboard loads in under 3 seconds on a mid-range phone and shows today's sales, payments mix, top items, low stock, kadan outstanding and online orders, refreshed within 5 minutes of sync | Performance test |
| AC-PLAT-001 | Lint, typecheck, unit, integration, e2e and build pass in CI on every pull request; production images are promoted from staging without rebuild | CI logs |
| AC-PLAT-002 | The isolation suite attempts cross-tenant reads and writes on every table and route for every role and finds none | CI test |
| AC-PLAT-003 | Alerts fire for sync lag, rejections, webhook signature failures, duplicate series and API error rates in staging drills | Drill record |
| AC-PLAT-004 | A point-in-time restore to any minute in the last 30 days succeeds in staging within 4 hours with checksum match | Restore drill |
| AC-PLAT-005 | A support engineer obtains a terminal's log bundle only after owner consent; remote deactivation takes effect within one sync | E2e test |
| AC-PLAT-006 | Privacy notices in Tamil and English are shown at signup and checkout; consent records exist for every marketing opt-in; a breach export lists affected principals within one hour | Checklist and test |
| AC-PLAT-007 | External penetration test findings of high or critical severity are closed before G11 | Report in TEST_LOG |
