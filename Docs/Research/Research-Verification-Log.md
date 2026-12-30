# Research Verification Log

Status: Living record · Owner: Founder · Last updated: 2026-12-30

Every factual claim in the 29 December 2026 research export, and every new fact used in this repository, gets a row. Verdicts: `CONFIRMED`, `CORRECTED` (true with a different value or date), `PARTLY` (true with caveats), `UNVERIFIED` (could not be checked from a primary source), `NOT APPLICABLE`, `NEW FACT` (not in the export; verified and used). Raw fact-check reports with full citations: `Docs/Research/Raw/A1` (market and competitors), `A2` (compliance and payments), `A3` (technology and platform), `A4` (hardware and integrations). All checks dated 2026-12-29.

## A. Market and competitors

| ID | Claim | Verdict | Verified value and source |
| --- | --- | --- | --- |
| RC-001 | India has about 10.55 crore MSME registrations (Udyam + UAP) | CONFIRMED | 10,55,60,656 classified registrations, Ministry of MSME dashboard "As on 29-12-2026". Parliamentary figure 10.26 crore as of 2026-11-30 (PIB, 2026-12-24). Always quote the date |
| RC-002 | Trading 4.35 crore | CONFIRMED | 4,35,31,022 (dashboard) |
| RC-003 | Services 4.14 crore | CONFIRMED | 4,14,18,315 (dashboard) |
| RC-004 | Manufacturing 2.06 crore | CONFIRMED | 2,06,11,305 (dashboard) |
| RC-005 | Registrations are not active businesses or paying customers | CONFIRMED (caveat) | Micro 99.44%; UAP 4.79 crore informal micro enterprises registered via banks |
| RC-006 | Tamil Nadu is a leading MSME state | CONFIRMED | 7,955,810 MSMEs (Udyam 4,947,794 + UAP 3,008,016), rank 3 (dashboard state page) |
| RC-007 | myBillBook basic plan starts at ₹349/month | PARTLY | Official FAQ still says ₹349/month; plan cards show Plus ₹291/month (₹3,490/year billed annually), Pro ₹333/month (₹3,990/year), Pro Max from ₹570/month billed annually |
| RC-008 | Named competitors already support offline POS, online stores, inventory, restaurant ordering and hotel bookings | PARTLY | Confirmed per vendor in `Competitor-Analysis.md`; eZee Absolute and Hotelogix pages blocked; Petpooja billing period not stated |
| RC-021 | Kirana store count (segment size implied) | PARTLY (estimates) | 12 million+ (Mitsui 2018), 13 million (Accenture and TRRAIN via Cornell 2026), 15 million+ (Redseer via IANS 2024); no official census |
| RC-022 | UPI dominates merchant payments | CONFIRMED (medium) | Nov 2026: 24,715 million transactions, ₹31.13 lakh crore; P2M 62.6% of volume (NPCI via search index; MediaNama) |
| RC-023 | Internet outages justify offline-first billing | PARTLY | No official outage dataset; TRAI 2025-26: Tamil Nadu internet subscribers per 100 population rural 57.57 vs urban 110.70; drive tests show operator-dependent coverage gaps |
| RC-024 | Fewer than 8% of kiranas use billing software | UNVERIFIED | Vendor marketing citing reports that could not be located; not used |
| RC-025 | Restaurant market size | CONFIRMED (medium) | ₹5,69,487 crore FY24 → ₹7,76,511 crore FY28; organised 43.8% (NRAI IFSR 2024 via FNB News) |
| RC-026 | Hotel universe | CONFIRMED (medium) | NIDHI+ about 60,375 registered accommodation units; about 2.48 million lodging rooms, branded under 8% (NITI Aayog June 2026 citing Hotelivate) |
| RC-027 | Zoho POS available in India | NEW FACT | Standard ₹649 per location per month billed annually with offline billing |
| RC-028 | Gofrugal pricing | UNVERIFIED | Pricing page under maintenance; restaurant page "starts at INR 500 per user, per month" |

## B. Compliance, payments and messaging

| ID | Claim | Verdict | Verified value and source |
| --- | --- | --- | --- |
| RC-015 | E-invoicing applies above a turnover threshold | CONFIRMED | Above ₹5 crore since 2023-08-01 (Notification 10/2023); 30-day IRP window for AATO ≥ ₹10 crore from 2025-04-01 (GSTN advisory 2024-11-05); 57th Council recommended extension to reverse-charge and imported services (not notified); B2C voluntary pilot "considered" for 2027-04-01, not notified |
| RC-016 | DPDP requirements apply | CONFIRMED | Rules G.S.R. 846(E) of 2025-11-13; Rule 4 from 2026-11-13; Rules 3, 5–16, 22, 23 from 2027-05-13; Board report within 72 hours; logs retained one year |
| RC-018 | A UPI QR being generated is not payment success; verified confirmation is required | CONFIRMED | Razorpay `qr_code.credited` webhook, PhonePe callback, Cashfree webhook, Paytm webhook; soundboxes expose no API |
| RC-029 | Invoice numbers: up to 16 characters, one or multiple series, letters, numerals, `-` and `/`, unique per financial year | CONFIRMED | CGST Rule 46(b) verbatim (CBIC); Rule 49 identical for bills of supply. Our series format is ≤ 16 characters |
| RC-030 | Composition scheme thresholds and bill of supply | CONFIRMED | ₹1.5 crore (₹75 lakh in eight States) per Notification 14/2019; s.10(2A) ₹50 lakh; bill of supply with "composition taxable person, not eligible to collect tax on supplies" (Rule 5(1)(f), Rule 49) |
| RC-031 | HSN digits by turnover | CONFIRMED | Notification 78/2020: 4 digits up to ₹5 crore (optional on B2C), 6 digits above |
| RC-032 | GST slabs after September 2025 | CONFIRMED | 5%, 18%, 40% from 2025-09-22; tobacco carve-out; hotel rooms ≤ ₹7,500 at 5% without ITC; 57th Council (2026-10-08) made no slab change; rate notifications effective 2026-02-01, 2026-05-01, 2026-11-01 |
| RC-033 | E-way bill threshold | CONFIRMED (TN medium) | ₹50,000 national (Rule 138); Tamil Nadu intra-State ₹1 lakh (TN Notification 09/2018, reproduction) |
| RC-034 | Dynamic QR on B2C invoices | CONFIRMED | Only for turnover above ₹500 crore (Notification 14/2020) |
| RC-035 | GST registration thresholds | CONFIRMED | ₹40 lakh exclusive goods (Notification 10/2019, excluding ten States), ₹20 lakh otherwise, ₹10 lakh in four States |
| RC-036 | FSSAI number on bills | CONFIRMED | 14-digit number on cash receipts, invoices and cash memos by all food businesses; enforced from 2022-01-01 (FSSAI orders 2021-06-08 and 2021-09-30) |
| RC-037 | Weighing scale verification periodicity | PARTLY | Act and Rule 27 confirmed; intervals read only from a State notice (class III annual, class IV two-yearly); Tamil Nadu schedule unverified |
| RC-038 | Packaged commodity declarations | CONFIRMED (dates medium) | Rule 6 declarations including MRP inclusive of all taxes and unit sale price; exemptions ≤ 10 g/mL and counter-weighed goods; 2026 e-commerce country-of-origin filter (Khaitan consolidation to Feb 2026) |
| RC-039 | Hotel reporting of foreign guests | CONFIRMED; TN domestic UNVERIFIED | Immigration and Foreigners Rules 2025 Rule 17: Form III within 24 hours of arrival and departure, one-year electronic retention; no Tamil Nadu domestic-guest rule or portal found |
| RC-040 | Payroll parameters | CONFIRMED (EPF ceiling medium; EPS base low) | EPF 12/12 with ₹25,000 ceiling from 2026-09-17; EPS base ₹15,000 vs ₹25,000 conflict; ESI 0.75/3.25 at ₹21,000; Greater Chennai PT slabs half-yearly Nil to ₹1,250; Labour Codes effective 2025-11-21, central rules 2026-05-08, TN rules draft |
| RC-041 | UPI MDR status | CONFIRMED | Framework (0.4% above ₹2,000, cap ₹300, flat ₹5 categories, P2PM exempt) announced for 2026-10-15 (DFS FAQ) and deferred with no date (Rajya Sabha reply 2026-12-22); zero MDR applies today |
| RC-042 | Gateway pricing | CONFIRMED (Cashfree, PhonePe medium) | Razorpay 2% + 18% GST, UPI QR 0.99%, POS UPI 0%; Cashfree 1.95%; PhonePe 1.99%; Paytm 1.99%; no setup or annual fees |
| RC-043 | WhatsApp Business Platform India rates | CONFIRMED (INR figures medium) | Marketing ₹0.8631; utility, authentication, service ₹0.115; 1,000 free service messages per number per month; service and in-window utility charged from 2026-10-01; INR billing by 2026-12-31 |
| RC-044 | SMS DLT | CONFIRMED (fees medium) | Principal Entity registration about ₹5,900 incl. GST per operator; header suffixes -P/-S/-T/-G from 2025-02-12; ₹0.11–0.25 per SMS |
| RC-072 | Only a person registered under GST may take input tax credit (CGST Act 2017, s.16(1)); used by ADR-015 to cost the purchases of an unregistered shop with their tax | UNVERIFIED | The official text could not be read on 2026-12-30: the CBIC list of GST Acts (`cbic-gst.gov.in/gst-acts.html`, read, last updated 21 September 2026) links the CGST Act to a page that answers 404; India Code (`indiacode.gov.in`) and `taxinformation.cbic.gov.in` failed with certificate errors. The composition case does not depend on it (`Compliance-Requirements.md` §1.3) |
| RC-074 | Food marked "use by" or "expiry" shall not be sold after that date | CONFIRMED | Food Safety and Standards (Labelling and Display) Regulations 2020, reg. 2(1)(u): the date "after which the product may not remain safe … and the food, shall not be sold or distributed for human consumption"; Food Safety and Standards Act 2006, s.27(3)(a): the seller is liable for food "sold after the date of its expiry". Gazette notification of 17 November 2020 on `fssai.gov.in` and the India Code text of the Act, both read on 2026-12-30 and the quotes re-read from the PDFs (`Docs/Research/Raw/A5-food-expiry-dates.md`). Used by ADR-017 |
| RC-075 | A pack with a shelf life of more than three months may show only the month and the year of its expiry | CONFIRMED | Same Regulations, reg. 5(10)(b)(i): day, month and year for a shelf life of up to 3 months; "the month and the year for products with a shelf life of more than three months". Read on 2026-12-30 (A5). The product stores a full date; what a shop enters for such a pack is OD-030 |
| RC-076 | The expiry date itself is the last day of sale; a month-and-year marking allows sale to the end of that month | UNVERIFIED | Both provisions act "after" the date, which read plainly leaves the date itself saleable; no provision says so in terms, and nothing found settles the month-and-year case (A5, read 2026-12-30). The product's rule (expired from the day after the date, ADR-017) is a product rule, not a statement of law |
| RC-077 | Storing food first-expiring-first is a duty of food businesses but not of retailers | CONFIRMED | Food Safety and Standards (Licensing and Registration of Food Businesses) Regulations 2011, Schedule 4, Part II, para 5.2.5 as substituted by the Amendment Regulations notified on 23 June 2026: storage "shall be subjected to First in First out, First Expire First Out, which shall not be applicable to retailers". Read on 2026-12-30 from `fssai.gov.in` (A5). So the product suggests the earliest expiry and does not enforce it (ADR-017) |
| RC-078 | A GST registration is for one State: a supplier registers in every State from which they make taxable supplies | CONFIRMED (text as on 30.09.2020) | CGST Act 2017, s.22(1): "liable to be registered under this Act in the State or Union territory … from where he makes a taxable supply"; s.25(1): "shall apply for registration in every such State or Union territory in which he is so liable". Read on 2026-12-30 from CBIC's consolidated text "As on 30.09.2020" (`cbic-gst.gov.in/pdf/CGST-Act-Updated-30092020.pdf`), each quotation found again in the file word for word (`Docs/Research/Raw/A6-gst-registration-by-state.md`). Not checked: amendments after that date. Used by ADR-019 |
| RC-079 | Within one State a person holds a single registration, and may ask for a separate one for each place of business | CONFIRMED (text as on 30.09.2020) | Same text, s.25(2): "shall be granted a single registration in a State or Union territory", with the proviso substituted from 1 February 2019: "may be granted a separate registration for each such place of business" (A6). So two outlets of a shop in one State are ordinarily under one GSTIN: the product's "branch" |
| RC-080 | Each registration is a distinct person, and an establishment in another State is the establishment of a distinct person | CONFIRMED (text as on 30.09.2020) | Same text, s.25(4): "in respect of each such registration, be treated as distinct persons for the purposes of this Act"; s.25(5): an establishment "in another State or Union territory … shall be treated as establishments of distinct persons" (A6). So a place in another State, or a place with a registration of its own, is another organisation in the product and never a branch (ADR-019) |

## C. Technology and platform

| ID | Claim | Verdict | Verified value and source |
| --- | --- | --- | --- |
| RC-009 | Cloudflare for SaaS: 100 hostnames included, $0.10 per additional | CONFIRMED | Free, Pro, Business include 100; $0.10 per additional; 50,000 maximum; billing period not stated |
| RC-010 | Apex domain proxying has limitations and paid options | CONFIRMED | Apex proxying and BYOIP are an Enterprise paid add-on; "No" on Free, Pro, Business; wildcard custom hostnames Enterprise-only |
| RC-011 | Electron has printer selection and silent-print APIs | CONFIRMED | `webContents.print` with `silent` and `deviceName`; `getPrintersAsync()` (electronjs.org) |
| RC-012 | Tauri uses WebView2 on Windows | CONFIRMED | v2.tauri.app; Tauri 2.13.1 current; Tauri 3 alpha; no official printer plugin |
| RC-013 | Angular SSR supports SEO and initial rendering | CONFIRMED | Angular 22.3.4; ^22 Active to 2027-06, LTS to 2028-06; ^21 LTS to 2027-06; twelve-month majors; incremental hydration default; Signal Forms stable (angular.dev) |
| RC-014 | Node.js LTS | NEW FACT | Node 26 Active LTS since 2026-10-28, end of life 2029-04-30; Node 24 maintenance to 2028-04-30; Node 22 to 2027-04-30 (nodejs/Release schedule) |
| RC-045 | TypeScript version for the monorepo | NEW FACT | TypeScript 7.1.2 is current (native compiler), but Angular 22.3 pins `typescript >=6.0 <6.1`; pin 6.0.3 |
| RC-046 | NestJS and Fastify | NEW FACT | NestJS 12.8.0 (12.0 on 2026-08-27, ESM core); `@nestjs/platform-fastify` depends on Fastify 5.12.10; Fastify 6 at rc.0 |
| RC-047 | PostgreSQL versions | NEW FACT | 19.0 released 2026-11-19; 18.7 recommended; 14 end of life 2026-11-12 |
| RC-048 | Redis licence; Valkey | NEW FACT | Redis 8.12.2 tri-licensed (RSALv2, SSPLv1, AGPLv3); Valkey 9.2.2 BSD-3-Clause |
| RC-049 | BullMQ | NEW FACT | BullMQ 6.9.6; v6 (2026-07-30) pluggable backends including PostgreSQL |
| RC-050 | Prisma status | NEW FACT | Prisma 8.0.1 (2026-12-22) is a new API (contract files, `db.orm`, PostgreSQL-only GA); Prisma 7.10.1 mature; RLS example extension marked not for production |
| RC-051 | Electron versions | NEW FACT | 45.8.2 (Chromium 156, Node 24.24.0); 46 stable about 2027-01-05 with Node 26; eight-week majors; latest three supported |
| RC-052 | Tauri printing | NEW FACT (medium) | No official plugin; community ESC/POS plugin single-maintainer, 31 stars |
| RC-053 | Windows code signing for an Indian company | NEW FACT | Microsoft Artifact Signing Public Trust not available to organisations in India (2026-11-20 docs); SSL.com EV $349/year list, token $379; DigiCert $696 and $972/year; EV no longer bypasses SmartScreen (Microsoft, 2026-08-17) |
| RC-054 | SQLite options for the POS | NEW FACT | better-sqlite3 13.2.0 with prebuilt win32 binaries; `node:sqlite` still Release Candidate in Node 26; sql.js in-memory |
| RC-055 | Offline sync frameworks | NEW FACT | PowerSync Node SDK 1.4.1, service 1.32.4, Apache-2.0, self-hostable, cloud from $0/$49/$599; ElectricSQL Apache-2.0 under Neon; RxDB SQLite storage paid; Replicache maintenance mode; WatermelonDB no Electron adapter |
| RC-056 | Cloudflare SaaS certificates | NEW FACT | Let's Encrypt, Google Trust Services, SSL.com; 90-day validity; HTTP, TXT or delegated validation; custom certificates Enterprise-only |
| RC-057 | R2 pricing | NEW FACT | Standard $0.0185 per GB-month for new accounts from 2027-01-01 (was $0.015); Class A $4.50, Class B $0.36 per million; egress free |
| RC-058 | India-region hosting prices | NEW FACT | DigitalOcean BLR1 4 vCPU/8 GB $48, managed PostgreSQL 4 vCPU/8 GB $122.10; Akamai Mumbai $48 and $126; Vultr $40; E2E C3.8GB ₹3,422; Hetzner has no India region; Google Cloud Mumbai not verified |
| RC-059 | Universal SSL covers apex and first-level subdomains only | CONFIRMED | Cloudflare Universal SSL limitations page: root and first-level subdomains covered; deeper levels need Advanced Certificate Manager or a custom certificate |
| RC-060 | Tooling versions | NEW FACT | Capacitor 9.2.1; Nx 24.2.1; pnpm 12.31.0; Playwright 1.66.1; Vitest 5.1.2; Socket.IO 4.8.4; OpenTelemetry JS 3.2.0 stable with 0.303.0 experimental |
| RC-073 | Cloudflare gives the page's nonce to the scripts it writes into pages (JavaScript Detections), so a policy with a nonce does not block them | CONFIRMED (documentation, and seen on the live site) | "If your CSP uses a `nonce` for script tags, Cloudflare will add these nonces to the scripts it injects by parsing your CSP response header"; the nonce must be in the response header, not a `<meta>` tag; with Bot Fight Mode the script is always on (`developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/`, read 2026-12-30). Used by ADR-016. Seen on `one.webshopify.in` on 2026-12-30, after the release of `2026.12.30-004d3d9`: Cloudflare's script carried the page's nonce and the browser blocked nothing (`TEST_LOG.md`) |

## D. Hardware and integrations

| ID | Claim | Verdict | Verified value and source |
| --- | --- | --- | --- |
| RC-017 | GS1 retail standards include conventional barcodes and 2D formats such as GS1 Digital Link QR | CONFIRMED | GS1 position paper (July 2026): by end-2027 all retail POS should read GS1 DataMatrix, Data Matrix and QR with GS1 Digital Link; linear barcodes not phased out |
| RC-061 | Not all thermal printers print Tamil Unicode; raster fallback may be needed | CONFIRMED | No checked printer (TVS, Epson, Rugtek, Posiflex, Xprinter, Everycom) has a native Indic font; image printing is the standard workaround |
| RC-062 | Hardware price bands | NEW FACT | 80 mm printers ₹4,451 (generic, Flipkart) to ₹10,498 (TVS RP 3230 ABW) and ₹14,169 (Epson TM-m30III); 58 mm ₹2,716; 2D scanners ₹3,899–7,800; label printers ₹10,500–14,807; Essae DS-252 ₹11,000 (RS-232 optional); SI-810LPR ₹28,000–50,000; drawers ₹2,500–5,800 |
| RC-063 | GS1 India fees | NEW FACT | 100 barcodes, one year, turnover ≤ ₹5 crore: ₹50,200 all-in (effective 2026-10-01); renewal ₹15,635; MSME-DI reimburses 80% up to ₹50,650 for micro manufacturers |
| RC-064 | Windows lifecycle | NEW FACT | Windows 10 support ended 2025-10-14, consumer ESU to 2027-10-12; Windows 11 24H2 Home/Pro ended 2026-10-14, 25H2 to 2027-10-13, 26H2 to 2028-10-10 |
| RC-065 | Swiggy and Zomato integrations "subject to partner access" | CONFIRMED | Zomato developer platform open but requires CERT-In VAPT, ISO 27001:2022 and SOC 1 Type 1 and 2 before a two-restaurant pilot; Swiggy routes through integrators |
| RC-066 | OTA integrations "subject to approvals" | CONFIRMED | Booking.com pausing new connectivity providers; Expedia 2027 programme open with full API duties; Agoda questionnaire; MakeMyTrip and Goibibo via channel managers |
| RC-067 | E-invoice API access for vendors | NEW FACT | NIC direct API needs ₹100 crore turnover; GSP or IRP route for others; IRIS IRP core APIs free to registered solution providers; GSTZen ₹0.18–0.50 per e-invoice |
| RC-068 | ONDC | NEW FACT | TSPs are not network participants; seller NP route open; ₹1.50 network fee status unverified; 500 million cumulative transactions by 2026-07-25 |
| RC-069 | UPI dynamic QR availability | NEW FACT | Razorpay, PhonePe and Cashfree available to ordinary merchants with webhooks or callbacks; Paytm Dynamic QR enterprise-only |
| RC-070 | Google listings | NEW FACT | Business Profile API needs a verified profile active 60+ days; Merchant Center free listings supported in India; Hotel free booking links via connectivity partnership in 3–9 weeks |
| RC-071 | WhatsApp routes | NEW FACT | Meta Tech Provider route (business verification, App Review, merchants pay Meta by card) or BSP plans (Interakt ₹2,799–3,799; Wati ₹2,699–16,799; Gupshup wallet) |

## E. Internal and brand claims

| ID | Claim | Verdict | Note |
| --- | --- | --- | --- |
| RC-019 | Earlier internal concept ("Webillify", July 2026) with ₹499/₹999/₹1,999 plans | NOT APPLICABLE | Internal history; not evidence; kept out of the public repository (OD-004) |
| RC-020 | Webshopify India is a brand or division of AsimoV MultiTech India | UNVERIFIED | Owner to confirm legal names (OD-015) |

## F. Still unverified (carried into the risk register)

Tamil Nadu scale re-verification schedule; Tamil Nadu domestic-guest register rule; EPS pensionable-wage base; unit-sale-price rule effective date; FSSAI labelling for shop-packed food; Meta's official INR rate card file; statutory retention period for GST records; the wording of CGST Act s.16(1) on who may take input tax credit (RC-072); the last day on which a pack may be sold, above all one marked with month and year only (RC-076); whether CGST Act s.22 or s.25 was amended after 30 September 2020 (RC-078 to RC-080 rest on the text of that date); which document has to travel with goods moved between two branches of one registration (for WSO-041); Gofrugal, eZee Absolute, Hotelogix, Swipe and Frappe Cloud official prices; Petpooja billing period; Cloudflare SaaS hostname billing period; Prisma 7 support horizon; Google Cloud Mumbai prices; Essae serial protocol and label-scale barcode layout; GS1 India prefix allocation; ONDC monthly volume and fee status; Swiggy direct eligibility; MakeMyTrip connectivity programme; Amazon.in hardware prices.
