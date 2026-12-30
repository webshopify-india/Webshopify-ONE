# A1 — Market size and competitor pricing fact-check (Webshopify One)

Checked on: 29 December 2026 (IST). All figures below were read from the cited pages on this date unless a page date is stated. Nothing in this document is filled from memory; where a page could not be read, the row says **COULD NOT VERIFY**.

Raw page/PDF snapshots used for this check are stored next to this file in `Docs/Research/Raw/_sources-A1/` (≈51 MB; delete or git-ignore if not wanted in the repo).

## 0. Access notes (affect confidence)

- `dashboard.msme.gov.in` serves a certificate the fetch tool rejects; it was read with `curl -k` (content is the public dashboard). `pib.gov.in` and `trai.gov.in` pages/PDFs were read with curl/pdftotext (WebFetch gets HTTP 403 from PIB).
- `npci.org.in` returns 403 / JavaScript-only shells to both fetch methods. UPI numbers come from the search-engine index of the official NPCI page URL plus three secondary reports (see A5).
- Bot walls that could not be passed (no attempt made to bypass): Hotelogix (Indusface challenge), eZee Absolute (Sucuri challenge), frappe.io / cloud.frappe.io (403), yourstory.com, hotelivate.com, cbinsights.com.
- Client-rendered pricing pages with no prices in the HTML: Vyapar (read instead from its own pricing API), Swipe (not recoverable), Zoho Commerce and Zoho One (read from the pricing JSON files the pages load).

## 1. Headline verdicts on the plan's claims

| Plan claim | Verdict | Verified value (source, as-of) |
|---|---|---|
| "10.55 crore MSME registrations (Udyam + UAP)" | **Confirmed** | 10,55,60,656 classified (Udyam 5,76,61,722 + UAP 4,78,98,934), MSME Dashboard, "As on 29-12-2026". Udyam portal home shows 10,56,06,342 total registrations / 10,55,60,656 classified as of 29/12/2026 10:30 AM. |
| "Trading 4.35 crore" | **Confirmed** | Trading 4,35,31,022 (dashboard, 29-12-2026) |
| "Services 4.14 crore" | **Confirmed** | Service 4,14,18,315 (dashboard, 29-12-2026) |
| "Manufacturing 2.06 crore" | **Confirmed** | Manufacturing 2,06,11,305 (dashboard, 29-12-2026) |
| "myBillBook starts at ₹349/month" | **Not supported by the plan cards** | The official pricing page's FAQ still says "Our basic plan starts at Rs.349/month", but the plan cards (yearly view) show Plus at ~~₹403~~ **₹291 /month**, "Pay ~~₹4833~~ **₹3490/year**. Billed annually"; Pro ~~₹665~~ ₹333/month (₹3,990/year, billed annually); Pro Max "Starts at" ~~₹1026~~ ₹570/month billed annually. All displayed per-month figures are annual plans expressed per month. Monthly-billing prices exist (toggle "Monthly / upto 20% off Yearly") but were not rendered in the fetched HTML. GST treatment not stated on the page. |

---

## PART A — Market size (official sources)

### A1. Total MSME registrations (Udyam + Udyam Assist Platform)

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| Total registered MSMEs (Udyam incl. UAP) | **10,55,60,656** (Total); Udyam **5,76,61,722**; UAP **4,78,98,934** | https://dashboard.msme.gov.in/ | Ministry of MSME, "MSME Udyam Registration Including UAP — R (real time) — As on 29-12-2026" | High | Dashboard tile "Formalisation of MSME (MSMEs and Informal Micro Enterprises (IMEs))". |
| Same, Udyam portal home | Udyam + UAP: total registrations **10,56,06,342**, total classified **10,55,60,656**; Udyam alone: 5,77,07,408 registrations / 5,76,61,722 classified; UAP 4,78,98,934 (all micro) | https://udyamregistration.gov.in/ | Ministry of MSME, "as of 29/12/2026, 10:30:27 AM" | High | Registered vs classified differ by ~45,686 (unclassified). |
| By activity | Manufacturing **2,06,11,305**; Service **4,14,18,315**; Trading **4,35,31,022** | https://dashboard.msme.gov.in/ | Ministry of MSME, As on 29-12-2026 | High | Sum = 10,55,60,642 (≈ total). |
| Employment reported | 46,66,22,084 | https://dashboard.msme.gov.in/ | Ministry of MSME, As on 29-12-2026 | High | — |
| Gender split | Male 6,56,91,186; Female 3,93,58,795; Others 4,98,392 | https://dashboard.msme.gov.in/ | Ministry of MSME, As on 29-12-2026 | High | Female ≈ 37.3%. |
| Earlier official snapshot (for growth rate) | ~9.78 crore total (as of 6 Oct 2026); Trading ~4.08 cr, Services ~3.77 cr, Manufacturing ~1.93 cr; ~43.28 crore employment; women-owned 37.6% | https://www.pib.gov.in/FactsheetDetails.aspx?Id=151082 | PIB factsheet (SME Growth Fund), data "As of 6 October 2026" | High | Registrations grew ≈0.78 crore in <3 months; most growth is UAP (informal micro enterprises). Quote dashboard date whenever a figure is used. |
| State-wise page total (same dashboard, separate snapshot) | Udyam Micro 5,71,10,919; Small 5,48,277; Medium 42,230; Total Udyam 5,77,01,426; IMEs (UAP) 4,78,98,835; **Total MSMEs 10,56,00,261** | https://dashboard.msme.gov.in/Udyam_Statewise.aspx | Ministry of MSME, real-time (fetched 29-12-2026) | High | Differs slightly from home tile because tiles refresh independently. |

### A2. Tamil Nadu registrations and rank

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| Tamil Nadu — Udyam + UAP today | Micro 4,901,412; Small 43,170; Medium 3,212; **Total Udyam 4,947,794**; **IMEs (UAP) 3,008,016**; **Total MSMEs 7,955,810** (≈79.56 lakh; ≈7.5% of India) | https://dashboard.msme.gov.in/Udyam_Statewise.aspx | Ministry of MSME, real-time (fetched 29-12-2026) | High | Micro/Small/Medium columns are Udyam only; UAP entries are all informal micro enterprises. |
| Tamil Nadu rank (Udyam + UAP) | **3rd**: 1 Maharashtra 13,070,889; 2 Uttar Pradesh 12,353,145; 3 Tamil Nadu 7,955,810; 4 West Bengal 7,199,001; 5 Karnataka 6,485,724; 6 Madhya Pradesh 6,360,303; 7 Rajasthan 6,138,173; 8 Bihar 5,931,608; 9 Gujarat 5,648,701; 10 Telangana 5,345,501 | same | same | High | — |
| Tamil Nadu rank (Udyam only, excl. UAP) | **3rd**: Maharashtra 8,606,779; UP 6,172,580; Tamil Nadu 4,947,794; then Rajasthan 3,755,786; Gujarat 3,612,159 | same | same | High | — |
| Official earlier snapshot | TN 6,227,609 (URP + UAP, 01/07/2020–28/02/2026); Maharashtra 10,144,478; UP 8,603,272; India 78,302,882 | https://www.pib.gov.in/PressReleasePage.aspx?PRID=2246892 | PIB (Ministry of MSME), posted 30 Mar 2026 (Annexure-I) | High | TN 3rd here too. |
| Newer parliamentary-reply table (secondary) | As of 30 Nov 2026: TN 77,68,298 registered (57,719 deregistered); Maharashtra 1,27,68,750; UP 1,19,76,606; India 10,26,78,837 (6,31,826 deregistered) | https://smestreet.in/msme-opportunities/india-udyam-uap-msme-registrations-november-2026-12936203 | SMEStreet, 22 Dec 2026, reporting a Government reply | Medium | Primary PIB/Sansad document not located; consistent with dashboard trend. |

### A3. Micro vs small vs medium (national)

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| Category split, Udyam + UAP | **Micro 10,49,70,201 (99.44%)**; **Small 5,48,236 (0.52%)**; **Medium 42,219 (0.04%)** | https://dashboard.msme.gov.in/ and https://udyamregistration.gov.in/ | Ministry of MSME, As on 29-12-2026 | High | Micro includes 4,78,98,934 UAP informal micro enterprises. |
| Category split, Udyam only | Micro 5,70,71,267; Small 5,48,236; Medium 42,219 | https://udyamregistration.gov.in/ | Ministry of MSME, as of 29/12/2026 10:30 AM | High | — |

### A4. Kirana stores, restaurants, hotels (estimates — no official census exists)

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| Number of kirana stores (estimate) | "The number of such stores is estimated to exceed **12 million**, which translates to about ten stores per 1,000 people" | https://www.mitsui.com/mgssi/en/report/detail/__icsFiles/afieldfile/2018/12/11/1810x_nozaki_e.pdf | Mitsui & Co. Global Strategic Studies Institute, Monthly Report October 2018 | Medium (old) | ESTIMATE. Kiranas hold "98% share" of food & grocery retail per the same report. |
| Number of kirana stores (estimate) | "**Over 15 million** kirana stores in India" | https://www.prokerala.com/news/articles/a1565006.html | IANS report on a Redseer Strategy Consultants report, 18 Sep 2024 | Medium | ESTIMATE; secondary report of Redseer's figure (eB2B context). |
| Number of kirana stores (estimate) | "roughly **13 million** kirana stores" (2021), attributed to Accenture and TRRAIN | https://business.cornell.edu/centers/2026/05/13/indias-digital-pull-revolution/ | Cornell SC Johnson College of Business, 13 May 2026 | Medium | ESTIMATE; widely repeated 12–13 million range; no single primary census. |
| Official kirana count | **COULD NOT VERIFY** — Invest India retail page carries no store count; no government census of kirana stores found | https://www.investindia.gov.in/sector/retail-e-commerce | Invest India (undated) | — | Treat any kirana number as an estimate with publisher + year. |
| Restaurants/food-service outlets, national (NRAI IFSR 2024) | **COULD NOT VERIFY** a national outlet count. Accessible NRAI-derived figures: FY24 market ₹5,69,487 crore → ₹7,76,511 crore by FY28 (8.1% CAGR); organised share 43.8% (FY24); Mumbai outlets 141,456 (organised + unorganised) | https://www.fnbnews.com/Top-News/national-restaurant-association-of-india-unveils-india-food-services-report-2024-79066 ; https://nrai.org/?p=19384 | FNB News 17 Jul 2024 (IFSR 2024 launch coverage); NRAI site (undated) says it represents "500000+ restaurants & an industry valued 5.69 Lakh Crore" | Medium (market size), — (outlet count) | NRAI's own press-release URL for IFSR 2024 returns 404; report PDF is paywalled. City figures only in coverage. |
| Hotels / accommodation units registered with Ministry of Tourism | NIDHI+ registry: **Hotel 27,061 registered / 1,753 classified**; Bed & Breakfast 13,710 / 831; Homestay 6,462 / 267; Guest House 5,896 / 0; Resort 2,706 / 61; Lodge & Tourist Home 1,887 / 0; Farm Stay 1,316 / 0; Heritage 396 / 68; Tented 332 / 3; House Boat 284; Apartment Hotel 273 / 6; Motel 31; Timeshare 19; Legacy Vintage 2 → ≈60,375 accommodation units registered (sum computed from the table) | https://nidhi.tourism.gov.in/home/ | Ministry of Tourism NIDHI+ (live counters, fetched 29-12-2026; no as-of date shown) | High (as registry count) | Registration is voluntary → undercount of the real hotel/lodge universe. Standalone restaurants registered: 152. |
| Hotel rooms, India (estimate) | "India's branded hotel inventory stood at **~0.2 million rooms in 2024**, accounting for less than 8% of the country's estimated **2.48 million total lodging rooms**" | https://www.niti.gov.in/sites/default/files/2026-07/Unlocking-Growth-in-Tourism-and-Hospitality-Sector.pdf | NITI Aayog, "Unlocking Growth in Tourism and Hospitality Sector", June 2026 (p.5; footnotes cite Hotelivate 2025 and Hotelivate 2024 "Sizing Up Indian Hospitality") | Medium-High | ESTIMATE (Hotelivate via NITI Aayog). FHRAI 2025–26 count: COULD NOT VERIFY (no accessible FHRAI figure). |

### A5. UPI volume/value and P2M share (latest month = November 2026)

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| UPI November 2026 | **762 banks live; volume 24,715.00 Mn (≈2,471.5 crore); value ₹31,12,916.56 Cr (≈₹31.13 lakh crore)** | https://www.npci.org.in/product/upi/product-statistics?financialYear=2026-27 | NPCI product statistics (official page is JavaScript-rendered and returned 403 to fetchers; row read from the search index of this URL) | Medium | Corroborated by MediaNama (28 Dec 2026): 24.72 bn / ₹31.13 lakh crore, down from 25.47 bn / ₹31.53 lakh crore in Oct 2026; also Inc42 and Zee Business. |
| P2M share, November 2026 | P2M **15.48 bn (62.6% of volume)**, **₹9.60 lakh crore (30.8% of value)**; P2P 9.23 bn (37.4%), ₹21.53 lakh crore (69.2%) | https://www.medianama.com/2026/12/223-upi-transactions-november-2026-roundup/ | MediaNama, 28 Dec 2026, citing NPCI UPI ecosystem statistics (npci.org.in/product/ecosystem-statistics/upi) | Medium | NPCI ecosystem page itself unreadable (403/JS). |
| Official context (PIB) | July 2026: 741 live banks; 2,365.8 crore transactions; ₹29.87 lakh crore. FY2025-26: >24,162 crore transactions, ~₹314 lakh crore | https://www.pib.gov.in/FactsheetDetails.aspx?Id=150962 (PDF: https://static.pib.gov.in/WriteReadData/specificdocs/documents/2026/aug/doc2026824968201.pdf) | PIB factsheet "UPI: Transforming India's Payment Landscape", 24 Aug 2026 | High | PIB factsheet has no P2M split. |

---

## PART B — Competitor pricing as published on 29 Dec 2026

Legend used in "Inclusions": Offline desktop POS = Windows/desktop app that bills without internet; Website = storefront/website builder; Domain = custom domain; e-Inv = GST e-invoicing (IRN); Inv = inventory.

### B1. myBillBook — https://mybillbook.in/pricing (redirects to /pricing-plans)

| Item | Verified value |
|---|---|
| Billing basis shown | Toggle "Monthly / upto 20% off Yearly"; cards rendered in yearly view say "Billed annually". Per-month figures are annual plans ÷ 12. |
| Plus | ~~₹403~~ **₹291 /month** — "Pay ~~₹4833~~ **₹3490/year**. Billed annually". 1 business, 1 user + 1 CA, unlimited devices, Android/iOS/Web, custom themes, "Create your Online Store", A4 printing, barcode scanning. |
| Pro ("Most Popular") | ~~₹665~~ **₹333 /month** — "Pay ~~₹7982~~ **₹3990/year**. Billed annually". Plus features + **Desktop app**, unlimited godowns, SMS & WhatsApp marketing (500/yr), label-printer barcodes, bulk download/print. |
| Pro Max | "Starts at ~~₹1026~~ **₹570 /month** Billed annually" (no yearly total shown). 2 businesses, 3 users + 1 CA (upgrade for more), unlimited e-way bills, **e-invoicing**, loyalty, recurring billing, **POS billing (desktop and web app)**, Tally export, user activity tracker. |
| FAQ text | "Our basic plan starts at Rs.349/month." (inconsistent with displayed cards). |
| GST | Not stated on page. |
| Offline / Domain | Not stated. Online store yes (Plus+); custom domain not mentioned. |
| Other | 7-day money-back guarantee; free trial via mobile app. |
| Confidence | High for displayed figures (read from page HTML, strikethrough confirmed via `text-decoration:line-through`). |

### B2. Vyapar — https://vyaparapp.in/pricing (client-rendered; prices read from the page's own API https://api1.vyaparapp.in/api/ns/tp/plans, server time 2026-12-29T13:20Z, currency INR, trialDays 7)

| Plan (duration, platform) | MRP → selling price |
|---|---|
| Silver 1 Year — Android | ₹1,199 → **₹699** |
| Gold 1 Year — Android | ₹1,399 → **₹799** |
| Silver 1 Year — Desktop | ₹6,399 → **₹3,799** |
| Gold 1 Year — Desktop | ₹7,699 → **₹4,099** |
| Silver 1 Year — Desktop + Mobile | ₹7,499 → **₹4,399** |
| Gold 1 Year — Desktop + Mobile | ₹9,099 → **₹4,799** |
| Silver / Gold 3 Year — Desktop | ₹14,699 → ₹8,599 / ₹17,099 → ₹9,099 |
| Silver / Gold 3 Year — Desktop + Mobile | ₹16,299 → ₹9,599 / ₹18,699 → ₹9,899 |
| Silver / Gold 3 Year — Android | ₹2,599 → ₹1,499 / ₹3,299 → ₹1,699 |
| Platinum 1 Year — Android / Desktop / Desktop + Mobile | ₹4,299 → ₹2,099 / ₹18,999 → ₹9,999 / ₹23,999 → ₹11,999 |
| Platinum 3 Year — Android / Desktop / Desktop + Mobile | ₹9,999 → ₹5,299 / ₹42,999 → ₹21,999 / ₹52,999 → ₹25,999 |
| Retail Pro (POS tier) 1 Year — Android / Desktop / Desktop + Mobile | ₹2,799 → ₹1,599 / ₹16,999 → ₹8,999 / ₹18,999 → ₹9,999 (3-year: ₹3,599 / ₹19,799 / ₹21,999) |
| Manufacturing Pro, Distributor Pro | Same price points as Retail Pro |
| Hardware bundles | e.g., Gold 1 Year Desktop + Mobile + 3-inch printer ₹13,198 → ₹8,898; 3-inch printer alone ₹7,000 → ₹4,099; 2-inch ₹4,499 → ₹2,199 |

Notes: "1 Year" = 366 days, "3 Year" = 1,098 days (licence durations in the API). Billing basis = one-off licence for the period (not monthly). GST treatment, user counts and feature matrix are not in the API and the page HTML has no text → not verified. Desktop plan is a Windows app (offline capability not verified here). Confidence: High for prices, Medium for interpretation (MRP vs selling = displayed strike-through vs offer).

### B3. Zoho Billing (India) — https://www.zoho.com/in/billing/pricing/

| Item | Verified value |
|---|---|
| Standard | **₹1,499 /organisation/month billed monthly; ₹1,249 /month billed annually**; up to 3 users; quotes & GST-compliant invoices; multi-currency; customer portal; custom domains; GST reports; 100,000 invoices/yr; billed revenue ≤ ₹8 crore |
| Premium | **₹3,499 monthly; ₹2,999 /month billed annually**; up to 10 users; subscription billing, hosted payment pages, proration, usage billing, dunning, custom modules |
| Enterprise | No price (contact) |
| Add-ons (IN) | User ₹540/mo (₹450 annual); Location ₹720 (₹600); Autoscan ₹499 (₹419); Timesheet ₹180 (₹150); SMS ₹75/credit; e-invoice add-on shown in page text as "€15 for 500 transactions" (INR not rendered); Premium Support ₹40,000/year or 20% of fee |
| GST | "*Prices are exclusive of GST." |
| Inclusions | No POS, no offline desktop, no inventory, no website builder. |
| Confidence | High (INR values taken from the page's embedded pricing object `IN`; the rendered text defaulted to US$ 39/79 for the fetcher's locale). |

### B4. Zoho POS (India) — https://www.zoho.com/en-in/pos/pricing.html (→ /en-in/pos/retail/pricing.html). Available in India with INR pricing.

| Plan | Price per location/month | Registers / users | Key inclusions |
|---|---|---|---|
| Free | **₹0** | 1 / 1 | 50 POS transactions/mo, inventory management, 1 Shopify store; "indefinitely free" |
| Standard | **₹649 billed annually / ₹799 billed monthly** (page meta: "Plans start at ₹649/ month") | 1 / 3 | Unlimited POS transactions, **offline billing**, e-way bills, serial & batch, barcode generation, price lists, multi-location |
| Professional | **₹1,299 / ₹1,599** | 3 / 10 | + 2 Shopify stores, 5,000 marketplace orders |
| Premium | **₹2,099 / ₹2,499** | 5 / 15 | + 5 Shopify stores, 10,000 marketplace orders |

Add-ons as printed: Users "₹99 billed annually / ₹999 billed monthly, per user"; Registers "₹199 / ₹1,999"; Storage locations "₹499 / ₹4,999"; SMS ₹75 for 300 (period wording ambiguous on page). Tax: "Local taxes (VAT, GST, etc.) will be charged in addition to the prices mentioned." 15-day trial. E-invoicing not mentioned; no website builder/custom domain (Shopify/marketplace integrations instead); cloud POS with offline mode (not a Windows-only desktop product). Restaurant POS (reported launched Nov 2026 with a free tier for outlets billing ≤ ₹12 lakh/yr — YourStory): **COULD NOT VERIFY** (article 403; /en-in/pos/restaurant/pricing.html 404). Confidence: High (retail).

### B5. Gofrugal (Chennai) — RetailEasy / ServQuick — https://www.gofrugal.com/pricing (→ /plans-pricing.html), /retail-cloud-pos-pricing.html, /restaurant-cloud-pos-pricing

| Item | Verified value |
|---|---|
| Prices | **COULD NOT VERIFY** — page says "our pricing page is currently undergoing maintenance"; every amount shows the placeholder "₹$". |
| Plans listed | Retail: Cash register, Starter, Standard, Professional, Enterprise (request quote). Restaurant: Basic, Elite ("Complete ERP"), Enterprise. Add-ons listed without prices (OrderEasy consumer ordering app, GoContactless QR menu, Servjoy steward app, loyalty, Tally integration, WhatsNow owner app "free for 1st year"). |
| Billing basis | Monthly or annual ("Pay for 10 months and use for a year!"); yearly subscription (licence only; training/implementation extra) or one-time licence + annual renewal (includes online training/implementation); OnPremise / Cloud toggle. "Starter, Standard, and Professional editions are best suited for businesses with less than five billing counters." Pricing is per store; "Additional user ₹$". |
| GST | "All prices mentioned above are inclusive of GST" (India purchases). |
| Only published price point | Restaurant POS page: billing software "starts at INR 500 per user, per month" (https://www.gofrugal.com/restaurant/restaurant-pos-software/). |
| ServQuick specifics | FAQ (https://www.gofrugal.com/support/servquick/faqs.html): subscription "starts with a free 14 day trial"; licence per Register (device) or per User; iPad app "continue billing and the data gets synced once the internet connection is up"; web app needs internet. ServQuick product page (https://www.gofrugal.com/cloud/restaurant-point-of-sale.html): "robust offline mode", online ordering, inventory; no prices. |
| Third-party (unverified) | SoftwareSuggest: Basic ₹500/store/month, Elite ₹1,100/store/month. |
| Confidence | High that official prices are currently unpublished; Low for any specific figure. |

### B6. Petpooja — https://www.petpooja.com/pricing (→ /poss/pricing)

| Item | Verified value |
|---|---|
| Base Plan | **"Price (ex tax) ₹12,000*"** — cloud billing, inventory, menu management, 90+ reports, Zomato/Swiggy integrations, "Unlimited Users & Terminals", Smart-Stock Manager, Purchase Manager, AI agent, online installation & training, 24x7 online support |
| Operations Manager add-on | Growth **₹20,000** (Captain App, Token Management, Zomato/Swiggy reconciliation, Tally integration, KDS; e-invoice not included) · Scale **₹30,000** (+ Table Reservation, Kiosk, 1,000 e-invoice credits) — ex tax |
| Marketing Manager add-on | Core **₹10,000** (CRM + Loyalty, Virtual Wallet, E-Bill, 4,000 WABA credits) · Growth **₹20,000** (+ "My Website / OOW" = own ordering website, Digital Display, 8,000 WABA) · Scale **₹30,000** (10,000 WABA, Meta Ads or 2 influencers) — ex tax |
| Billing basis | **Not stated on page** (whether ₹12,000 is per year or per month, per outlet) → COULD NOT VERIFY. Footnote: "Exclusive of applicable taxes"; "Plans and offerings are indicative and subject to change." |
| Offline | "Offline POS" is a listed product; not priced on page. E-invoicing only via Scale credits. Custom domain not mentioned. |
| Confidence | High for printed amounts; the billing period is unverified. |

### B7. Restroworks (formerly Posist) — https://www.restroworks.com/pricing/

Pricing **not published** (quote form). Page text: "Your number comes from the modules you switch on, how many locations you run, and how much of your hardware we can reuse"; "No long contracts"; hardware-agnostic. Inventory and Digital Ordering modules exist; offline not stated. Confidence: High (that it is quote-based).

### B8. eZee Absolute (Yanolja Cloud Solution) — https://www.ezeeabsolute.com/pricing.php

**COULD NOT VERIFY** — HTTP 307 to a Sucuri JavaScript challenge ("Javascript is required"); no alternative official price page found. Third-party only: Capterra lists USD flat monthly rates from $23.86 (Hotel Classic) upward; G2 says "contact vendor". Confidence: —.

### B9. Hotelogix — https://www.hotelogix.com/pricing (also /pricing.php, /pricing-pms.php, /independent-property-pricing)

**COULD NOT VERIFY** — all URLs return an Indusface bot-check interstitial ("Checking you before accessing site"). Search-index snippets of the official page (unverified): Freemium $0; Premium $3.99 per room/month (minimum billing $65); Enterprise $5.99 per room/month (minimum $90); "month-on-month subscription"; booking engine / channel manager add-ons from $1 per room (minimum $25). Techjockey (unverified, undated) shows INR ₹250 / ₹375 / ₹599 per room per month with minimum billing ₹4,250 / ₹6,375 / ₹8,985. Confidence: Low.

### B10. Shopify India — https://www.shopify.com/in/pricing

| Plan | Billed yearly | Billed monthly | 3rd-party payment fee | Staff accounts | Inclusions |
|---|---|---|---|---|---|
| Basic | **₹1,499/mo** | **₹1,994/mo** | 2% | not included | Online store + custom domain connection (domain bought separately), POS Lite not mentioned |
| Grow | **₹5,599/mo** | **₹7,447/mo** | 1% | 5 | — |
| Advanced | **₹22,680/mo** | **₹30,164/mo** | 0.6% | 15 | — |
| Plus | "Starts at ₹1,75,000/mo" | same | 0.2% | unlimited | includes 20 POS Pro locations |

Other: trial "Try 3 days free, then ₹20/month for 3 months"; **POS Pro ₹7,000/mo per location** add-on; Starter plan not shown on the India page; India card-processing rates not listed; GST on the subscription fee **not stated** on the pricing page; Shopify help (https://help.shopify.com/en/manual/taxes/india-gst): "Shopify doesn't create a GST-compliant bill" (merchants need a third-party app for GST invoices); no GST e-invoicing; POS is a cloud app (no offline Windows desktop POS). Confidence: High.

### B11. Odoo (India pricing) — https://www.odoo.com/pricing-plan (serves /pricing by geo-IP; INR shown as "Rs")

| Plan | Billed yearly (per user/month) | Billed monthly (per user/month) | Inclusions |
|---|---|---|---|
| One App Free | **Rs 0** | — | One app, unlimited users, Odoo Online |
| Standard | **Rs 725** (first-12-months discount price shown: Rs 580*) | **Rs 950** (discounted Rs 760*) | All apps on Odoo Online (POS, Website, eCommerce, Inventory, Accounting, CRM…) |
| Custom | **Rs 1,350** (discounted Rs 1,080*) | **Rs 1,690** (discounted Rs 1,350*) | All apps + Odoo.sh/on-premise, Studio, Agentic AI, multi-company, external API |
| Light User | Rs 195 | — | — |

Footnotes on page: "(*) The discount is valid for 12 months, for initial users ordered." "(**) Cost for Odoo.sh hosting not included." Tax statement not found on page. The same URL showed CAD prices when fetched from a Canadian IP — pricing is geo-dependent. Odoo POS offline capability not verified here. Confidence: High.

### B12. Zoho One — https://www.zoho.com/one/pricing/ (INR from the page's pricing JSON `one-pricing-val.json`, mapped to the card IDs)

| Plan | INR per user/month, annual licensing | INR per user/month, monthly | USD shown on page |
|---|---|---|---|
| Standard — All Employee Pricing ("Must purchase license for ALL employees"; card note "First year only") | **₹1,250** (JSON also carries ₹1,800 under `zplan-first-year`, likely the post-first-year rate — unconfirmed) | **₹2,500** | US$37 annual (US$45 monthly) |
| Standard — Flexible User Pricing ("Purchase license for any no. of users") | **₹3,500** | **₹4,000** | US$90 annual (US$105 monthly) |
| Essentials / Free | USD-only sets in JSON (US$9 annual / US$11 monthly; Free $0); INR shows "-" | | |

FAQ: "Zoho One prices do not include VAT" (no GST wording). Includes 50+ apps (incl. Zoho Commerce, Books, Inventory); POS not listed. Confidence: Medium-High (JSON ↔ card mapping confirmed; "first year only" treatment unclear).

### B13. ERPNext / Frappe Cloud — https://frappecloud.com/pricing (→ https://cloud.frappe.io/pricing) and https://frappe.io/erpnext/pricing

| Item | Verified value |
|---|---|
| Official pricing pages | **COULD NOT VERIFY** — frappe.io and cloud.frappe.io return HTTP 403 to both fetch methods. |
| Verified official doc | "Tiny Plan ($5 / month)": 0.5 compute hour/day, 250 MB database, 2.5 GB disk; "available only on Mumbai, KSA & Virginia region"; limited app set, no custom apps, no downgrade to it (https://docs.frappe.io/cloud/tiny-plan). https://docs.frappe.io/cloud/pricing (updated 2026-05-30) describes compute-based pricing, no figures. |
| Search-index snippets of official pages (unverified) | Site plans "from $5 onwards /mo, or ₹410 onwards /mo"; shared hosting tiers ₹410 / ₹820 / ₹2,050 / ₹3,075 / ₹4,100 per month; ERPNext FAQ "from $25 / ₹2,500 a month on the New Frappe Cloud, or from $10 / ₹820 a month on Frappe Cloud Classic"; sites "microbilled on a daily basis". |
| Model | ERPNext is open source (no per-user licence); you pay for hosting size. POS (offline-capable in browser), website, inventory, India GST e-invoicing exist as app features (not price-page facts). GST treatment on hosting bills: not seen. |
| Confidence | Low-Medium. |

### B14. Dukaan — https://mydukaan.io/pricing

| Plan | Price (one-time yearly payment, INR, "includes GST") | Per-order service fee | Stores / staff / warehouses | Custom domain |
|---|---|---|---|---|
| Free | **₹0** | 4.99% | 1 / 1 / 1 | not included |
| Starter | Regular ₹2,500 → offer **₹1,999/year** | 3.99% | 1 / 2 / 2 | included |
| Growth | Regular ₹8,000 → offer **₹3,999/year** | 1.99% | 3 / 5 / 5 | included |
| Infinity | Regular ₹50,000 → offer **₹39,999/year** | 0.99% | 10 / 20 / 20 | included |
| Enterprise | Custom | custom | custom | custom |

"One payment covers 12 months of access and includes GST"; purchases do not auto-renew; service fee capped at ₹200/order (not on manual orders); unlimited products on all plans; inventory on paid plans; POS not mentioned; no desktop/offline. Confidence: High.

### B15. Marg ERP — https://margcompusoft.com/marg-price-list.html (margerp.com/pricing → margcompusoft.com/pricing returns 404)

| Edition (India, Nepal, Bhutan — ₹; one-time licence) | Price | Users | Annual renewal ("MARG ARC CHARGES") |
|---|---|---|---|
| Marg ERP Nano | **₹5,550** + 18% GST | max 2 users / 2 companies; ₹3,000 per extra user or company | ₹2,400 + 18% GST |
| Basic Edition ("Limited Edition") | **₹10,300** + 18% GST | 1 user full rights; ₹3,000/extra user, max 2 | ₹3,990 + 18% GST |
| Silver Edition ("Popular") | **₹13,900** + 18% GST | 1 user full rights + 1 view-only user; ₹3,000/extra user or company | ₹4,780 + 18% GST |
| Gold Edition | **₹26,000** + 18% GST | unlimited users, unlimited extra companies | ₹9,550 (up to 25 users/companies) or ₹19,100 (unlimited) + 18% GST |

International: Basic $350, Silver $600, Gold $1,150. Desktop (Windows) product → offline by nature; e-invoicing/website inclusions not stated on the price page. Confidence: High.

### B16. TallyPrime — https://tallysolutions.com/buy-tally/ (and official guide https://tallysolutions.com/business-guides/tallyprime-total-cost-of-ownership-india/, "Updated on Dec 14, 2026")

| Licence | Rental 1 month | Rental 3 months | Rental 12 months | Lifetime (perpetual) |
|---|---|---|---|---|
| TallyPrime Silver (single PC) | **₹750** + 18% GST | ~~₹2,250~~ **₹2,138** + 18% GST | ~~₹9,000~~ **₹8,100** + 18% GST | **₹22,500** + 18% GST (includes 1-year TSS) |
| TallyPrime Gold (multi-user, LAN) | **₹2,250** + 18% GST | ~~₹6,750~~ **₹6,413** + 18% GST | ~~₹27,000~~ **₹24,300** + 18% GST | **₹67,500** + 18% GST (includes 1-year TSS) |

Rentals "Auto-renew until cancelled", include TSS. TSS renewal after year 1 (TCO guide): Silver ₹4,500 + GST ("₹5,310/year (with GST)"), Gold ₹13,500 + GST. TallyPrime Cloud Access add-on (e.g., "+ ₹1,800 for 3 months"); WhatsApp add-on ₹1,300 + GST (guide). Includes invoicing, inventory, GST, e-invoicing & e-way bills; offline Windows desktop — yes; no website builder/domain. Confidence: High.

### B17. BUSY Accounting Software — https://busy.in/pricing/

| Edition | Type | Price (excl. GST; "*GST to be added to the price") | Notes |
|---|---|---|---|
| Express | free | Free | — |
| Basic (BUSY 21) | perpetual | **₹11,000** | BLS renewal ₹4,000/360 days (single user) |
| Standard (BUSY 21) | perpetual | **₹16,500** | "Auto E-Invoice & E-Way Bill Generation*"; unlimited simultaneous users in same office; BLS ₹6,500 |
| Enterprise (BUSY 21) | perpetual | **₹22,000** | multiple offices; BLS ₹7,500 |
| START (BUSY Magic) | subscription / 360 days | **₹5,000** | — |
| SMART (BUSY Magic) | subscription / 360 days | **₹8,000** ("₹9,440 including 18% GST") | EWB + e-invoice up to 10,000 |
| POWER (BUSY Magic) | subscription / 360 days | **₹12,000** | up to 20,000 |
| POWER+ (BUSY Magic) | subscription / 360 days | **₹50,000** | up to 50,000; 10 users |
| BUSY Online (cloud) | per 360 days | ₹10,800 (Access) / ₹16,800 (SQL), excl. GST | — |

Offline Windows desktop — yes; no website/domain. Confidence: High.

### B18. QueueBuster — https://queuebuster.co/pricing

No prices published: "Individual — For SMBs and businesses with a requirement of up to 10 licenses" and "Enterprise — customized plan"; monthly or annual; possible one-time setup fee; features list includes "Offline Mode" and "eStore"; currency/GST not stated. Confidence: High (that it is quote-based).

### B19. Swipe — https://getswipe.in/pricing

| Item | Verified value |
|---|---|
| Official prices | **COULD NOT VERIFY** — page is client-rendered (Next.js); the pricing chunk is not served to non-browser clients. Page JSON-LD: Offer "price 0, INR — Free plan with unlimited invoices". Refund-policy text in the HTML names **PRO, JET, RISE and BIZ** plans, confirms **monthly plans exist** ("Refunds are not applicable on monthly plans"), "15-day refund policy on the PRO plan only… deduction of INR 199.00", and that BIZ includes "E-Way Bills, E-Invoicing, Online Store". |
| Third-party listings (unverified) | Capterra / GetApp / Software Advice: PRO ₹2,999, JET ₹4,199, RISE ₹5,499, RISE + E-Invoice ₹7,499 — "per user per year"; free plan available. |
| Confidence | Low for prices. |

### B20. Zoho Commerce (India) — https://www.zoho.com/commerce/pricing/ (INR from the page's pricing JSON `commerce-pricing-val.json`, mapped to the plan cards; INR selected in currency menu)

| Plan | Billed annually (₹/month) | Billed monthly (₹/month) | Users / listings | Inclusions |
|---|---|---|---|---|
| Starter (Micro-store) | **₹99** ("Available with an annual purchase only") | — | 1 / 25 | mobile-friendly micro-store; custom domain not listed |
| Standard | **₹599** | **₹999** | 2 / 500 | custom domain (map your own; domain not included), 0% transaction fee, ONDC channel, 50 GB |
| Professional ("Most popular") | **₹1,799** | **₹2,999** | 5 / 2,500 | + live shipping rates, digital downloads, multi-currency, WhatsApp commerce |
| Premium | **₹3,499** | **₹3,999** | 10 / 10,000 | + price lists, quotes, 3 inventory locations, custom modules |
| Plus | **₹4,999** | **₹5,999** | 10 / 10,000 | + purchasing, UoM conversion, barcode generation, stock counting, picklists |

Add-ons: extra user ₹150/month annual (₹180 monthly); extra location ₹600 (₹720); Jumpstart onboarding ₹29,999 / ₹74,999 / ₹1,49,999. GST not stated on this page (Zoho's POS page states taxes are extra). POS not mentioned; no offline desktop. Confidence: High for prices (JSON), Medium for GST.

---

## PART C — Market facts

### C6. Billing-software adoption among kiranas; churn / price sensitivity

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| Share of kiranas using GST billing software | "<8% kirana stores currently use GST billing software" under "Indian kirana market — 2026"; sources listed as "FICCI India Retail Report 2025 · BCG India Grocery Study 2024 · Accountune merchant data Q1 2026"; a separate "survey of 12,000+ Indian kirana store owners (Jan–Apr 2026)" is about manual-billing costs | https://accountune.com/kirana-store-billing-software | Accountune (billing-software vendor), 2026 | Low | Vendor marketing; no methodology; cited FICCI/BCG documents not located. |
| Tech-enablement baseline | "3% tech-enabled as of 2018"; "70% of kirana stores in major cities expressed willingness to adopt technology" (RedSeer); Accenture: digitised kiranas saw revenue growth of 20–300% and profit growth of 30–400% | https://business.cornell.edu/centers/2026/05/13/indias-digital-pull-revolution/ | Cornell, 13 May 2026 | Medium | Willingness ≠ usage. |
| Digital tooling / payments adoption | ~36% of kiranas had adopted some digital tooling by 2021 (NASSCOM 2022, as cited); 80.6% of 1,054 kirana owners/merchants "open to accepting digital payments" (Amazon Pay–Pahle India Foundation, 2026) | (from search results: rjpn.org JETNR2604354.pdf; ibsintelligence.com) | Academic paper citing NASSCOM; IBS Intelligence news | Low-Medium | Payments, not billing software. |
| Churn / price sensitivity of billing-app subscribers | **COULD NOT VERIFY** — no company disclosures, investor letters or independent surveys with churn or renewal rates for myBillBook, Vyapar, Swipe or Khatabook were found; only opinion blogs. | — | — | — | Observable proxies: most vendors sell annual licences with heavy strike-through discounts (Vyapar MRP → ~40–45% off; myBillBook ~28% off; Dukaan 20–50% off), which indicates price-led selling but is not churn data. |

### C7. Internet reliability / rural connectivity in Tamil Nadu (official TRAI data)

| Claim/question | Verified value | Source URL | Publisher and page date | Confidence | Notes |
|---|---|---|---|---|---|
| TN wireless base and rural share | Tamil Nadu LSA wireless subscribers **85.50 mn** (31 Mar 2026): rural **25.74 mn (30.10%)**, urban 59.76 mn [Table 1.4] | https://trai.gov.in/sites/default/files/2026-10/YIR_05102026_0.pdf | TRAI, "Indian Telecom Services Yearly Performance Indicators 2025-26", released 5 Oct 2026 | High | — |
| TN tele-density | Rural **72.77%**, urban 135.98%, total 107.79% (31 Mar 2026) [Table 1.5] | same | same | High | — |
| TN internet subscribers | **69.01 mn** total (rural 20.36 mn, urban 48.65 mn); broadband rural 19.97 mn / urban 47.18 mn; per 100 population: **rural 57.57, urban 110.70, total 87.01** [Tables 1.38, 1.42] | same | same | High | Rural internet reach is roughly half of urban. |
| TN wireline | 3.97 mn (rural 0.27 mn = 6.87%) [Tables 1.31–1.32] | same | same | High | Fixed broadband is overwhelmingly urban. |
| TN mobile base, Nov 2026 | **74,126,446** mobile subscribers (Airtel 31,590,310; Vodafone Idea 11,497,621; BSNL 6,384,170; Reliance Jio 24,654,345) [Annexure 1.1]; TN overall tele-density **110.75** (Nov 2026); active (VLR/HLR) proportion TN **93.35%** (Airtel 96.83, BSNL 87.24, VI 80.48, Jio 97.71) [Annexure 2.1] | https://www.trai.gov.in/sites/default/files/2026-12/Report_TSD_24122026.pdf (press note https://www.trai.gov.in/sites/default/files/2026-12/PR_No.174of2026.pdf) | TRAI, Telecom Subscription Report for November 2026, released 24 Dec 2026 | High | — |
| Network quality — southern TN towns | Independent Drive Test, Virudhunagar, Sivakasi & Tenkasi, 16–18 June 2026: CSSR Airtel 100.00%, **BSNL 83.11%**, **RJIL 89.10%**, VIL 100.00%; drop-call rate 0.00 / 1.37 / 0.00 / 0.48%; average download Airtel 160.82 Mbps, **BSNL 6.30 Mbps**, RJIL 273.49 Mbps, VIL 26.47 Mbps; upload 22.44 / 2.94 / 18.64 / 12.50 Mbps; p50 latency 36.54 / 46.14 / 26.71 / 36.17 ms | https://trai.gov.in/sites/default/files/2026-07/IDT_TN_20072026.pdf | TRAI IDT report, Tamil Nadu LSA, June 2026 (released 20 Jul 2026) | High | Quality varies sharply by operator in semi-urban/rural TN. |
| Network quality — Chennai | IDT Chennai, July 2026: samples with poor signal Airtel 43, **BSNL 1,072**, RJIL 159, VIL 54 (of ~56k each); no-coverage samples 7 / **191** / 0 / 0; dropped calls 0/500, 12/499, 1/514, 1/508; CSSR 95.81 / 92.98 / 99.85 / 99.85%; DCR 0.00 / **2.67** / 0.15 / 0.15%; average download 125.49 / **11.40** / 302.97 / 38.76 Mbps vs declared typical 18 / 5 / 15 / 15; packet loss DL 0.25 / 2.64 / 0.48 / 0.44% | https://www.trai.gov.in/sites/default/files/2026-09/IDT_TN_17092026.pdf | TRAI IDT report, Tamil Nadu LSA, July 2026 (released 17 Sep 2026) | High | Even in Chennai, coverage gaps and >2% drop rates exist on at least one network. |
| Official outage / downtime statistics for TN | **COULD NOT VERIFY** — TRAI publishes QoS benchmarks and drive tests, not outage logs; no DoT/TRAI dataset of broadband outages for Tamil Nadu was found. | — | — | — | The offline-first requirement is supported by (a) rural internet reach ≈ half of urban, (b) operator-dependent coverage gaps and call-drop rates in TRAI drive tests — not by a direct outage statistic. |

---

## Appendix — source snapshots saved in `Docs/Research/Raw/_sources-A1/`

msme_dashboard.html, statewise.html (Udyam_Statewise.aspx), pib2246892.html, pib_fs151082.html, pib_upi_fs.html + pib_upi_factsheet.pdf, smestreet.html, trai_yir2026.pdf/.txt, trai_pr174.pdf, trai_tsd_nov2026.pdf/.txt, trai_idt_tn_jul2026.pdf/.txt (June 2026 test), trai_idt_tn_sep2026.pdf/.txt (July 2026 test), niti_tourism.pdf/.txt, mitsui.pdf/.txt, mybillbook.html, vyapar_plans_WEB.json (+ vyapar_bundle.js), zoho_billing_in.html, zohopos.html, zoho_commerce_in2.html + zoho_commerce_pricing.json, zoho_one_global.html + zoho_one_pricing.json, zp_pricing.js, odoo_in.html, marg_pricelist.html, tally_buy.html, tally_tco.html, busy (via fetch only), petpooja.html, gofrugal.html / gofrugal_cdn.html, swipe.html, shopify.html, hotelogix.html (challenge page), ezee.html (challenge page), frappe*.html (403 pages).
