# Project Status

Status: Living record · Owner: Founder · Last updated: 2027-01-02

## Where we are

| Item | State |
| --- | --- |
| Stage | M05 Platform Core and M06 Catalogue and stock are built but for what waits on a decision or hardware. **M07, the billing counter, is well under way** since 2026-12-30, ahead of plan, and M10 has begun with credit notes and the kadan book. M00 discovery continues as it becomes possible |
| Product home | **Live at `https://one.webshopify.in` since 2026-12-30** (OD-022): introduction, sign-in and the application, as one tile on the company's server behind the main website's Cloudflare Tunnel (OD-008, ADR-013, WSO-030). A visitor starts a 5-day demo or a paid account (OD-023). The pages follow the look of `www.webshopify.in` (OD-027, WSO-031). Checked on the server and from the internet (TEST_LOG). Not open to the public yet: search engines are told not to list it; sign-in codes are passed on by a person until the SMS sender exists (OD-029, ADR-014); legal texts (OD-026) and the opening date (OD-025) are open. Design: `Docs/Architecture/System-Design.md`; operation: `Docs/Operations/Runbooks/Deployment.md` |
| Live version | `2027.1.2-baa22f9` since 2027-01-02: up to reports in Rust (WSO-084), 35 migrations, six services. Finding items by voice (WSO-071) is in the counter only and for tests. Built and not yet live: 'About this shop' and complaints on websites (WSO-086), migration 0036. In Rust: websites, pictures, orders, items, reading stock, reports; in TypeScript: writing stock, bills, purchases, kadan, accounts. Publishing a website waits for a domain (OD-011) |
| Counter for Windows | A test installer exists and is not published (ADR-030); it is unsigned, so Windows warns. The last one (`e514564`) has everything built for the counter but the faster search by voice (WSO-075) |
| Next release | 01012027 Foundation: documentation set (plus any M05 scaffold) on `main`, tagged `v01012027`; then 01062027 Retail Alpha |
| Production development | Authorised early by OD-019 (2026-12-29); G10 recorded as passed; G01–G09 remain review checkpoints |
| Repository | Public (OD-003) |
| Project board | https://github.com/users/webshopify-india/projects/1 |

## Done so far

- Research export from 29 December 2026 reviewed; eight material corrections identified (see `Docs/Plan/Development-Roadmap.md` §7).
- Four fact-checks against primary sources complete (market and competitors; compliance and payments; technology and platform; hardware and integrations); 71 claims logged in `Docs/Research/Research-Verification-Log.md`.
- Research documents: market, competitors, compliance, hardware, integrations, interview plan, benchmark plan, retail, restaurant and hotel requirements.
- Product: vision, scope, PRD v0, feature registry v0, acceptance criteria v0, market pitch.
- Business: pricing strategy with support-cost model, business model, go-to-market.
- Architecture: system, multi-tenant, offline sync, database, custom domain, security, technology stack; ADR-001 to ADR-006.
- Plan: conventions, roadmap with dated milestones M00 to M21 and gates G01 to G14, release plan from 01012027, development plan, machine-readable schedule.
- GitHub: labels, 22 milestones, 36 issues and 36 board items created from the schedule.

## The billing counter, piece by piece (M07)

| Piece | State | Record |
| --- | --- | --- |
| Billing by barcode or name, weights, split payment, receipts in Tamil and English, printer page | Built; no real printer tried | WSO-006, ADR-024, ADR-025 |
| Belongs to a shop; bills reach the cloud once each, also after days without internet | Built | WSO-052, ADR-026 to ADR-029 |
| Windows installer | Built, tested on Windows Server 2025 | WSO-053, ADR-030 |
| Discounts within the owner's limit; bills put aside | Built | WSO-054, ADR-031 |
| PINs, lock, manager's approval | Built | WSO-055, ADR-032 |
| Shifts and the cash drawer | Built | WSO-056, ADR-033 |
| HSN digits and e-invoices by turnover | Built; e-invoices themselves are refused, not made | WSO-068, ADR-044 |
| Quick keys | Built; no touch screen tried | WSO-067, ADR-043 |
| Returns with a credit note, at any counter of the shop | Built; bills of other counters need a connection | WSO-057, WSO-066, ADR-034, ADR-042 |
| Kadan at the counter, payments on accounts | Built | WSO-059, ADR-035 |
| Buyers with a GSTIN, goods to another State (IGST) | Built; one question to the accountant | WSO-060, ADR-036 |
| Profit and loss of a month | Built; an accountant has not compared it | WSO-065, ADR-041 |
| Day book with expenses | Built; no balances, no pictures of receipts | WSO-064, ADR-040 |
| GST report: tables of GSTR-1 and GSTR-3B, Excel file, registers of sales and purchases | Built; an accountant has not compared it; no JSON | WSO-062, WSO-063, ADR-038, ADR-039 |
| Bills on A4, as a PDF and as a link | Built; no real A4 printer tried | WSO-061, ADR-037 |
| UPI with confirmation from the bank, e-invoices, quick keys, updates by themselves, weighing scale | Not begun | ISS-083, `Docs/Plan/milestones.json` |
| Seven days without internet, power cuts, speed on a small PC | Partly shown on a Linux PC; the reference PC is missing | WSO-006 |

## In progress

- WSO-006, the benchmark on real hardware: needs a small Windows PC, two receipt printers and a scale.
- Release 01012027: everything is on `main`. The tag `v01012027` is the owner's to give on the release day.

## Blocked or waiting on the owner

- OD-004 publication of raw export and posters.
- OD-006 team and capacity confirmation.
- OD-014 chartered accountant engagement for G08.
- OD-017 pilot geography and interviewers.
- OD-007 prices: ₹699 a month for One Retail is the figure to test, not yet approved; paid sign-up cannot open without it (WSO-029). OD-009 is decided: Razorpay.
- OD-021 monitoring providers: nobody is told when the live site is down.
- OD-028 a copy of the daily backups off the server; OD-029 the SMS sender for sign-in codes.
- OD-011 the domain for customer websites, now that `one.webshopify.in` is the product's own host.
- OD-024 rules at the end of a demo; OD-025 the opening date of public sign-up; OD-026 legal texts for the entry site.
- OD-020 making the repository private.

## Next steps

Tasks in `TASKS.md` on 2027-01-02: 86 in all; 24 completed (confirmed by the owner on 2026-12-30), 48 delivered and waiting for the owner's review, 1 in progress, 1 ready, 7 blocked on a decision or on hardware, 5 in the backlog.

**For the owner, first of all**

- **Choose the domain for shop websites** (OD-011): a name of its own, not under `webshopify.in`. Nothing else keeps shops' websites from going out.
- **Try the counter** on a Windows PC with a receipt printer: it is the largest part that no person has used yet. The installer is handed over by file, not published.
- **Confirm the tasks in review** (WSO-048 to WSO-086) and the decisions ADR-024 to ADR-061 behind them.
- **The accountant** (OD-014): questions 9 to 15 in `Docs/Research/Compliance-Requirements.md` §8 decide how receipts and credit notes look.
- **A code-signing certificate**, so that Windows stops warning of the installer.

**For the owner**

0. Done on 2026-12-30: the batch on QR labels (WSO-047) and the pack label (WSO-044) are on the live site, version `2026.12.30-65ec799`; prices above the MRP in an import (WSO-048) since `2026.12.30-a8465f7`. **Before a pilot shop sticks a pack label on a pack**, have someone who knows Legal Metrology practice look at one (ISS-067).
1. Sign in once on `https://one.webshopify.in` (the first real sign-in is the last check of the live site; the security release is in place since 2026-12-30, so nothing stands in the way). It is also the first look at the Stock, Expiry, Stock counts and Branches screens with real entries: all are on the live site, none has been used there. The code is read on the server; the command is in `Docs/Operations/Runbooks/Deployment.md`, "Give someone a sign-in code".
2. Copy `infra/casaos/.env` from the server into the password manager. Without its backup passphrase no backup can be restored.
3. Done on 2026-12-30: pull requests #38 to #49 are merged into `main`, in order, on the owner's word. What stays with the owner is the reading behind them: the tasks are still `REVIEW` until their acceptance criteria and decisions are confirmed (item 6).
4. Decisions that unblock work: the SMS sender (OD-029, WSO-032); a copy of the backups off the server (OD-028, WSO-033); monitoring (OD-021, WSO-037); the approval of a price (OD-007, WSO-029); making the repository private (OD-020); the opening date and legal texts (OD-025, OD-026); a host name for staging (WSO-036).
5. Read the Tamil text of the entry pages, of the purchase screens, of the stock, expiry and count screens, of the Branches page, of the transfer screens and the printed challan, of the new Labels page and of the Pack labels page (`Docs/Design/screens/admin/45` to `48`), or have a second reader do it.
6. Confirm the three acceptance criteria and the feature added for purchases (AC-PUR-004 to AC-PUR-006, F-PUR-006) and the decision behind them (ADR-015); the two criteria added for batches (AC-INV-011, AC-INV-012) with their decision (ADR-017); the one added for stock counts (AC-INV-013) with its decision (ADR-018); and the two added for branches (AC-ADMIN-013, AC-ADMIN-014) with their decision (ADR-019), which also says that a place in another State is a separate account; the one added for transfers (AC-INV-014) with its decision (ADR-020); the one added for barcodes (AC-INV-015) with its decision (ADR-021); the two added for QR codes on labels (AC-INV-016, AC-INV-017) with their decision (ADR-022); and the one added for pack labels (AC-INV-018) with its decision (ADR-023).
7. Decide what the product proposes for a pack whose expiry is printed as month and year only (OD-030). The law allows such a marking and does not say which day of the month is the last day of sale.
8. Say whether a closed branch should count towards a plan's number of branches, and what a smaller plan does to the branches a shop has (OD-031). Today only open branches count, and a smaller plan closes nothing.
9. Say how far the product goes on the label of a pack of food (OD-032). Since WSO-044 the product prints a pack label with what Legal Metrology asks of every pack, and says on the screen that this is not enough for food, which is most of what a maligai shop packs. With the same decision: whether the sentence that tells a shop to register as a packer stays; whether the label's captions should be in Tamil as well as English; and who reads a printed label with someone who knows the practice before a pilot shop sticks one on a pack (ISS-067).

**For engineering, with no decision needed**

1. In M06 nothing is left that can be built without a decision or hardware: the food part of the pack label waits for OD-032, and label printers in their own language with the scan on two scanner models wait for the hardware of the M01 benchmark (WSO-045). Small things found on the way: exemptions and a remembered maker on the pack label (ISS-068), scale codes in the import file (ISS-064).
2. From the security baseline's open items: fence people's records by shop (ISS-042); make references between a shop's tables carry the shop, as batches now do (ISS-048); consider holding the fence between branches in the database too (ISS-057); make the restore drill independent of the live database (ISS-039); image scanning and a package list per image (ISS-044); update the build and test tools past their advisories (ISS-043).
3. Done with WSO-049: every field error in the reader's language (ISS-052).
3a. Done with WSO-050: cost prices only for owner, manager and accountant (OD-034).
4. Done with WSO-051: every list is measured at laptop width in both languages, also with long names and large amounts.
5. Done 2026-12-31: CGST Act s.16(1) read from the official site, ISS-037 closed.

**Needs the server's administrator**

- Hand the backup folder to an unprivileged user so that the backup service need not run as root (ISS-041): one `chown` on `/DATA/AppData/webshopify-one/backups`, then a small change to the tile.

**Already planned**

- M01 benchmark from 2027-01-05, to confirm or reopen ADR-002.
- Interviews and alpha-shop recruitment continue as they become possible (OD-017 when they start).

**What exists, in one paragraph.** M05: workspace and core schema with row-level security (WSO-019); sign-in by one-time code, sessions, organisation selection and counter registration (WSO-020); permissions, entitlements and audit (WSO-021); the admin application in Tamil and English (WSO-022); logs with request ids, encrypted backups and a restore drill (WSO-023); people, roles and the cashier PIN (WSO-024); the product's home and accounts with the 5-day demo (WSO-027, WSO-028); the deployment as one tile, live at `one.webshopify.in` (WSO-030); the entry site in the main website's look (WSO-031). M06, started early: the catalogue with CSV import (WSO-025), the stock ledger (WSO-026), and suppliers, purchase bills received into stock, returns, payments and the supplier ledger, where a mistake is put right by a new entry and never by editing (WSO-038, ADR-015; on the live site since 2026-12-30), and batches with their expiry dates: stock by batch, first-expiring first, the expiry list and write-off (WSO-039, ADR-017), and stock count sessions, counted without seeing the records and posted once as differences (WSO-040, ADR-018). Both are on the live site since 2026-12-30 (version `2026.12.30-dee1dcd`, released on the owner's word), as is everything before them; none of it has been used there yet, because the live site has no account. And branches: a second place of the same shop with a bill prefix of its own, the branch one works in chosen in the top bar, and access by branch enforced on every route kept by branch (WSO-043, ADR-019). On the live site since 2026-12-30 (version `2026.12.30-3a63c4c`, released on the owner's word); not used there yet. And transfers between branches: sent in one step, on the way until the other branch says what arrived, what was short written off there, printed as a delivery challan (WSO-041, ADR-020). On the live site since 2026-12-30 (version `2026.12.30-1ebc0a6`, released on the owner's word); not used there yet. And the shop's own barcodes: a number for an item that has none, scale codes and barcodes that carry a weight or a price, one answer to what a scanned code stands for, and item labels and weighed labels printed by the browser (WSO-042, ADR-021). Checked by a software decoder, not yet tried on a printer or a scanner. On the live site since 2026-12-30 with the same release; not used there yet. A label may carry a QR code instead of a barcode, as the person printing chooses (OD-033, WSO-046, ADR-022): on the live site since 2026-12-30 (version `2026.12.30-fc3ab32`); not used there yet. The security baseline is written and checked on every change (WSO-034, `Docs/Operations/Security-Baseline.md`, ADR-016; on the live site since 2026-12-30 as version `2026.12.30-004d3d9`, with the stricter content policy seen working through Cloudflare). Open in M05: e-mail sign-in (WSO-035), staging (WSO-036), error tracking and uptime (WSO-037).
