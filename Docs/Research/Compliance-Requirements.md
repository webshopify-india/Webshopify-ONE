# Compliance Requirements

Status: Draft v1 for chartered accountant review (G08) · Owner: Founder · Last updated: 2026-12-30 · Evidence: `Docs/Research/Raw/A2-compliance-payments.md`; §3.2 from `Docs/Research/Raw/A5-food-expiry-dates.md`

Each rule below was read from the primary source named on 2026-12-29 unless stated. "Product rule" is what the software must do; "Release" is where it lands. Items marked **CA** need confirmation by a chartered accountant before G08; items marked **UNVERIFIED** could not be read from a primary source.

## 1. GST documents

| # | Rule (source) | Product rule | Release |
| --- | --- | --- | --- |
| 1.1 | **Serial numbers** (CGST Rule 46(b), CBIC text): "a consecutive serial number not exceeding sixteen characters, in one or multiple series, containing alphabets or numerals or special characters — hyphen or dash and slash … unique for a financial year". Rule 49 (bill of supply) has the same wording | Series per terminal and document type; allowed characters `[A-Za-z0-9/-]`; separators count towards 16; gap-free within a series; reset on 1 April. Format `<Type><Branch><Counter>/<YY>/<NNNNNN>` (max 16). Format letters **CA** | R1 |
| 1.2 | **Tax invoice contents** (Rule 46 (a)–(s)): supplier name, address, GSTIN; date; recipient details if registered; for an unregistered recipient with taxable value **₹50,000 or more**, name, address, delivery address, State name and code; HSN; description; quantity and unit; total value; taxable value; rate and amount of tax; place of supply for inter-State; reverse-charge flag; signature (not needed on electronic invoices); IRN QR where e-invoiced | Invoice template carries every field; POS prompts for customer name, address and State when a B2C bill reaches ₹50,000; electronic invoices omit signature | R1 |
| 1.3 | **Bill of supply** (s.31(3)(c), Rule 49, Rule 5(1)(f)): composition taxpayers issue a bill of supply, no tax lines, no ITC, with the words "composition taxable person, not eligible to collect tax on supplies" at the top; "composition taxable person" on every signboard | Organisation tax mode `composition` switches all documents to bill of supply with the mandated header; onboarding checklist reminds about the signboard | R1 |
| 1.4 | **Composition thresholds** (s.10; Notification 14/2019): ₹1.5 crore preceding-year turnover; ₹75 lakh in eight special States; services up to 10% of turnover or ₹5 lakh; s.10(2A) ₹50 lakh for others at 6%; excludes ice cream, pan masala, tobacco manufacturers | Onboarding captures scheme; alerts as turnover approaches limits | R1 |
| 1.5 | **Small-value rule** (s.31(3)(b), Rule 46 proviso): a tax invoice need not be issued for supplies under ₹200 to an unregistered recipient who does not ask for one; a consolidated tax invoice is issued at the close of each day | Optional per-organisation "daily consolidated invoice" for sub-₹200 B2C sales; default remains one bill per sale **CA** | R1.1 |
| 1.6 | **Invoice-cum-bill of supply** (Rule 46A): a registered person supplying taxable and exempt goods to an unregistered person may issue a single invoice-cum-bill of supply | Grocery shops selling exempt (unbranded staples) and taxable items get document type `M` (invoice-cum-bill of supply) automatically for mixed B2C bills **CA** | R1 |
| 1.7 | **HSN digits** (Notification 78/2020, from 1 April 2021): turnover up to ₹5 crore → 4 digits; above ₹5 crore → 6 digits; up to ₹5 crore may omit HSN on B2C invoices | Store HSN at 6–8 digits; print per the organisation's turnover setting; always print on B2B | R1 |
| 1.8 | **Rates** (56th Council, 3 Sept 2025; in force 22 Sept 2025): standard 18%, merit 5%, demerit 40%; tobacco and pan masala at legacy rates until cess obligations end; hotel rooms ≤ ₹7,500 per unit per day at 5% without ITC; stand-alone restaurants 5% without ITC; further rate notifications effective 1 Feb 2026, 1 May 2026 and 1 Nov 2026; 57th Council (8 Oct 2026) made no slab change | Effective-dated tax rate table seeded with 0, 5, 18, 40 and legacy 12 and 28 for historic documents; tobacco and pan masala excluded from R1 or flagged; restaurant and hotel defaults in R2 and R3 | R1 |
| 1.9 | **E-invoicing** (Notification 10/2023: aggregate turnover above ₹5 crore from 1 Aug 2023; Rule 48(4)–(5); GSTN advisory 5 Nov 2024: 30-day IRP reporting for AATO ≥ ₹10 crore from 1 April 2025); 57th Council recommended extending to reverse-charge receipts and imported services (not yet notified); voluntary B2C pilot "considered" for 1 April 2027, not notified | Most target customers are below ₹5 crore. Design invoice data to be IRP-ready (6-digit HSN, IRN and signed-QR fields); GSP integration in R1.1 or earlier if a pilot needs it; 30-day alert | R1.1 |
| 1.10 | **E-way bill** (Rule 138: consignment value above ₹50,000 inclusive of tax, excluding exempt lines; Tamil Nadu Notification 09/2018: intra-State threshold ₹1 lakh and a list of 100 exempt goods) | State-configurable threshold; Tamil Nadu intra-State ₹1 lakh; NIC API later | R1.1 |
| 1.11 | **Dynamic QR on B2C invoices** (Notification 14/2020): only for turnover above ₹500 crore | Not a legal requirement for our customers; UPI QR on bills is a payment feature | — |
| 1.12 | **Registration thresholds** (s.22; Notification 10/2019): ₹40 lakh for exclusive goods suppliers (not in ten listed States), ₹20 lakh otherwise, ₹10 lakh in Manipur, Mizoram, Nagaland, Tripura | Organisation mode `unregistered` issues plain cash memos; alert when sales approach the threshold | R1 |
| 1.13 | **Registration by State** (CGST Act s.22(1), s.25(1), (2), (4), (5), CBIC consolidated text as on 30.09.2020; RC-078 to RC-080): a supplier registers in every State from which they supply; one registration in a State, or by choice one per place of business; each registration is a distinct person, and an establishment in another State is the establishment of a distinct person | An organisation holds one GSTIN and one State. A branch is a place of that business in that State: its State is taken from the organisation and cannot be given (ADR-019). A place in another State, or one with a registration of its own, is another organisation. Goods moved between branches stay within one registered person; the document that travels with them is not looked up yet (WSO-041) **CA** | R1 |

## 2. Data protection (DPDP Act 2023 and Rules 2025)

| # | Rule (source) | Product rule | Release |
| --- | --- | --- | --- |
| 2.1 | **Commencement** (G.S.R. 846(E), 13 Nov 2025): Rules 1, 2, 17–21 immediately; Rule 4 (consent managers) from 13 Nov 2026; Rules 3, 5–16, 22, 23 from **13 May 2027** | Every obligation below is live before the alpha pilot (Aug 2027) | R1 |
| 2.2 | **Notice** (Rule 3): plain language, understandable on its own, itemised description of personal data, specified purposes, means to withdraw consent as easily as given, exercise rights, complain to the Board | Tamil and English notices at signup, in the store checkout and in customer-facing messages | R1 |
| 2.3 | **Security safeguards** (Rule 6): encryption or masking, access control, logs and monitoring, backups, retention of logs and personal data for one year unless law requires otherwise, safeguards in processor contracts | Encryption at rest and in transit, RBAC, immutable audit log retained ≥ 1 year, tested backups, processor clauses in our terms | R1 |
| 2.4 | **Breach** (Rule 7): inform affected principals without delay; inform the Board without delay and file a detailed report within **72 hours** | Incident process and breach export so merchants can report in time; Webshopify reports for platform-held data | R1 |
| 2.5 | **Erasure** (Rule 8): erase when purpose is served; retain logs ≥ 1 year; 48-hour notice before erasure for Third Schedule entities (not our customers) | Customer anonymisation tool preserving tax documents; retention schedule | R1 |
| 2.6 | **Children** (Rule 10): verifiable parental consent | We do not knowingly collect children's data; no age-gated features | — |
| 2.7 | **Processors**: the merchant is the Data Fiduciary; Webshopify One is a Data Processor bound by contract | Data processing terms in subscriber agreement; processor list in notices; follow merchant instructions on deletion | R1 |
| 2.8 | **Rights** (PIB backgrounder): respond to access, correction and erasure requests within 90 days | Built-in tools for merchants; support process for platform data | R1 |

## 3. Food businesses

| # | Rule (source) | Product rule | Release |
| --- | --- | --- | --- |
| 3.1 | **FSSAI number on bills** (FSSAI orders of 8 June 2021 and 30 Sept 2021; enforced from 1 Jan 2022): the 14-digit licence or registration number on cash receipts, invoices and cash memos by all food businesses; both documents when two are issued; only system-generated government documents exempt | Branch-level FSSAI number field, 14-digit validation, printed on every sale document for grocery, sweet shops, bakeries, restaurants and hotels serving food | R1 |
| 3.2 | **Expiry dates** (FSS (Labelling and Display) Regulations 2020, reg. 2(1)(u) and 5(10); FSS Act 2006, s.27(3)(a); read 2026-12-30, `Docs/Research/Raw/A5-food-expiry-dates.md`): food marked "use by" or "expiry" shall not be sold after that date, and the seller is liable for food sold after it. The date is printed as day, month and year for a shelf life of up to three months; month and year are enough above that. Storing first-expiring-first is not a duty of retailers (Licensing Regulations, Schedule 4, para 5.2.5 as substituted in June 2026). **UNVERIFIED:** whether the printed date is itself the last day of sale, and until which day a pack marked with month and year only may be sold (OD-030) | Batches carry their expiry date; a batch counts as expired from the day after it; expired stock is listed, flagged with every first-expiring-first suggestion and written off in one entry (ADR-017). First-expiring-first is suggested, not enforced. What the counter does when an expired batch is scanned (refuse, or warn) is decided with the POS | R1 |

## 4. Legal Metrology

| # | Rule (source) | Product rule | Release |
| --- | --- | --- | --- |
| 4.1 | **Verification of scales** (LM Act 2009 ss.24, 33; LM (General) Rules Rule 27 as amended 2021): trade scales must be verified and stamped periodically; penalty ₹2,000–10,000, then imprisonment. Periodicity read only from a State notice applying Rule 27 (West Bengal, 2022): class III scales every year, class IV every two years. **Tamil Nadu schedule UNVERIFIED** | Device registry records verification stamp expiry per scale and alerts before expiry (default annual) | R1.1 |
| 4.2 | **Pre-packaged goods** (LM (Packaged Commodities) Rules 2011 as amended to Feb 2026): applies to goods packed without the buyer present; exempt above 25 kg/25 L, packs ≤ 10 g/10 mL (not tobacco or pan masala), and items weighed in the buyer's presence. Declarations: manufacturer/packer name and address (food follows FSS Act), common name, net quantity, month and year of manufacture (food per FSS rules), best-before where applicable, "maximum retail price inclusive of all taxes", consumer-care phone and e-mail, unit sale price (per g below 1 kg, per kg from 1 kg; not needed when equal to MRP), optional barcode/QR; lower-MRP stickers allowed. Effective date of the unit-sale-price rule **UNVERIFIED** (1 Oct 2022 or 1 Jan 2024). E-commerce listings must show declarations except month and year; country-of-origin filter for imported products from 1 July 2026 | Label designer template "in-house pack" with every mandatory field and validation; online store product pages show the declarations; food packs also need FSSAI labelling (separate check, **UNVERIFIED** here) | R1 |

## 5. Hotels and lodges

| # | Rule (source) | Product rule | Release |
| --- | --- | --- | --- |
| 5.1 | **Foreign guests** (Immigration and Foreigners Rules 2025, Rule 17; G.S.R. 596(E), 1 Sept 2025; amended 1 June 2026 without changing Rule 17): every foreigner including OCI cardholders furnishes particulars on arrival; Form III transmitted electronically within **24 hours of arrival** and departure details within 24 hours of departure; records kept electronically for at least one year; "accommodation" includes lodges, homestays, hostels, paying-guest houses | Front desk captures passport and visa data; Form III export matching the portal fields (indianfrro.gov.in; no public API verified); arrival and departure timers; one-year retention; inspection export | R3 |
| 5.2 | **Domestic guests in Tamil Nadu**: **COULD NOT VERIFY** a State rule or online guest-reporting portal mandating ID and registers for Indian guests; the central Sarais Act 1867 still exists | Configurable ID capture and guest register following common police practice; store ID type and number, not scans, by default | R3 |

## 6. Payroll (for One People, R3)

| # | Rule (source) | Product rule |
| --- | --- | --- |
| 6.1 | **EPF** (EPF Scheme 2026; S.O. 5109(E), 17 Sept 2026): 12% employee, 12% employer (8.33% to EPS, 0.5% EDLI); wage ceiling **₹25,000** from 17 Sept 2026 (was ₹15,000). EPS pensionable-wage base conflict: ₹15,000 (G.S.R. 890(E)) vs ₹25,000 (EPFO FAQ) — **UNVERIFIED** | Effective-dated statutory parameters; EPS base configurable until resolved; September 2026 proration rule |
| 6.2 | **ESI** (esic.gov.in): 0.75% employee, 3.25% employer; wage ceiling ₹21,000 (₹25,000 for persons with disability); employees up to ₹176 per day exempt from their share; re-notified under the Social Security Code from 21 Nov 2026 | Parameters with effective dates; six-monthly contribution periods |
| 6.3 | **Professional tax, Greater Chennai** (GCC circular, effective 2024-25 second half): half-yearly slabs Nil up to ₹21,000; ₹180 (₹21,001–30,000); ₹425 (₹30,001–45,000); ₹930 (₹45,001–60,000); ₹1,025 (₹60,001–75,000); ₹1,250 above ₹75,000 | Slabs per urban local body, half-yearly deduction; other bodies configured on onboarding |
| 6.4 | **Labour Codes**: effective 21 Nov 2025; central rules notified 8 May 2026; Tamil Nadu State rules still draft as of Nov 2026 | Wage definition and compliance texts configurable; validated by a payroll professional before marketing (G13) |

## 7. Payments and messaging

| # | Rule or price (source) | Product rule | Release |
| --- | --- | --- | --- |
| 7.1 | **UPI MDR** (DFS FAQ 15 Sept 2026; Rajya Sabha reply 22 Dec 2026): a framework of 0.4% on P2M transactions above ₹2,000 (cap ₹300 at ₹75,000 and above; flat ₹5 for some categories; small P2PM merchants up to ₹1 lakh a month stay at zero) was announced for 15 Oct 2026 and then **deferred with no new date**; zero MDR applies today; merchants may not surcharge UPI | Fee schedule as configuration (today 0%); analytics show the ₹2,000 threshold; no UPI surcharge feature | R1 |
| 7.2 | **UPI limits** (NPCI circular effective 15 Sept 2025, via DD News): default retail P2M per-transaction cap ₹1 lakh; higher limits for specific categories | Validate bill payment amounts against the configured cap | R1 |
| 7.3 | **Gateway fees** (vendor pages, Dec 2026): Razorpay 2% platform fee + 18% GST, T+2 settlement, UPI QR product 0.99%, POS UPI 0%; Cashfree 1.95%; PhonePe PG 1.99%; Paytm PG 1.99%; no setup or annual fees at any of the four; all four offer per-order dynamic UPI QR with webhook or callback confirmation | Gateway choice OD-009; dynamic QR with webhook verification; status-poll fallback; settlement report | R1 |
| 7.4 | **WhatsApp Business Platform** (Meta docs; INR card as reported): per-message pricing; marketing ₹0.8631, utility ₹0.115, authentication ₹0.115, service ₹0.115 after 1,000 free service messages per month per number; service and in-window utility messages charged from 1 Oct 2026; INR billing migration by 31 Dec 2026; BSP plans ₹2,699–3,799 per month (Interakt, Wati) or wallet-based (Gupshup, AiSensy) | R1 uses click-to-chat links only (no API cost); R4 campaigns through a BSP or the Cloud API with consent records and per-message cost shown to the merchant | R1 / R4 |
| 7.5 | **SMS** (TRAI TCCCPR; second amendment 12 Feb 2025): Principal Entity registration on operator DLT portals (₹5,900 incl. GST, often yearly), header suffixes -P/-S/-T/-G, pre-registered templates and consent templates; per-SMS ₹0.11–0.25 + GST | Platform sends OTPs and bill links under Webshopify's registered header and templates; merchant-branded senders later | R1 |

## 8. Questions for the chartered accountant (G08)

1. Confirm the series format letters and the two-digit financial-year convention in §1.1.
2. Confirm use of the invoice-cum-bill of supply for mixed grocery bills to unregistered customers (§1.6) and when a plain bill of supply is required instead.
3. Confirm whether to offer the daily consolidated invoice (§1.5) and its exact content.
4. Confirm GSTR-1 table mapping (B2B, B2CS, HSN summary) and GSTR-3B summary design before M10.
5. Review the effective-dated rate table and the handling of legacy 12% and 28% documents.
6. Confirm statutory retention period for tax documents (not verified in this check) so the retention schedule in Security-Architecture can be fixed.
7. Review payroll parameters and the EPS base conflict before One People (R3).

## 9. Unverified items carried forward

Tamil Nadu scale re-verification schedule; Tamil Nadu domestic-guest register rule; EPS pensionable-wage base; unit-sale-price rule effective date; FSSAI labelling requirements for shop-packed food; Meta's official INR rate card file; statutory retention period for GST records; whether CGST Act s.22 or s.25 was amended after 30 September 2020 (§1.13 rests on the text of that date); the document that travels with goods moved between branches of one registration; the last day on which a pack may be sold, above all one marked with month and year only (§3.2, OD-030).
