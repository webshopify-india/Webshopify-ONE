# Competitor Analysis

Status: Draft v1 (pricing verified 2026-12-29; hands-on trials pending for G01) · Owner: Founder · Last updated: 2026-12-29 · Evidence: `Docs/Research/Raw/A1-market-competitors.md`

Prices are as displayed on each vendor's official page on 2026-12-29. "Per month" figures marked "annual" are annual plans divided by twelve. GST treatment is stated where the page states it. "COULD NOT VERIFY" means the official page could not be read; third-party figures are given only as unverified context.

## 1. Who we compete with, by segment

| Segment | Direct competitors (India) | Indirect |
| --- | --- | --- |
| Grocery and general retail billing | myBillBook, Vyapar, Zoho POS, Gofrugal RetailEasy, Marg ERP, TallyPrime, BUSY, QueueBuster, Swipe | Notebook and calculator; WhatsApp; accountant's Tally |
| Online store and website for small retailers | Dukaan, Zoho Commerce, Shopify, Odoo Website and eCommerce, Instamojo | Google Business Profile, Instagram and WhatsApp catalogues |
| Restaurants | Petpooja, Restroworks (Posist), Gofrugal ServQuick, Zoho POS Restaurant (reported new, unverified) | Aggregator merchant apps |
| Hotels and lodges | eZee Absolute (Yanolja), Hotelogix, Djubo, STAAH, AxisRooms, QloApps (open source) | Registers and spreadsheets; OTA extranets |
| Integrated suites | Zoho One, Odoo, ERPNext (Frappe) | — |

## 2. Verified pricing (2026-12-29)

| Vendor and product | Entry and typical prices | Billing basis | GST | Offline desktop POS | Website and custom domain | Inventory | E-invoicing | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **myBillBook** (FloBiz) | Plus ₹3,490/yr (shown as ₹291/mo); Pro ₹3,990/yr (₹333/mo) adds desktop app; Pro Max from ₹570/mo | Annual plans; monthly toggle exists | Not stated | Desktop app from Pro; POS billing (desktop and web) in Pro Max; offline not stated | Online store from Plus; custom domain not mentioned | Yes | Pro Max | FAQ still says "starts at ₹349/month" (stale) |
| **Vyapar** | Android ₹699–799/yr; Desktop Silver ₹3,799/yr, Gold ₹4,099/yr; Desktop + Mobile ₹4,399–4,799/yr; Retail Pro (POS tier) desktop ₹8,999/yr by its plan data; its POS page says ₹308/month billed annually + GST (₹3,696/yr), the same as Gold there. Unresolved, `Pricing-Strategy.md` §2 | Licence for 1 or 3 years (prices from the page's own API; shown with strike-through MRP) | Not stated | Windows desktop app (offline capability not verified here) | Not a website builder | Yes | Not stated | Hardware bundles sold (printers) |
| **Zoho POS** (India) | Free (50 transactions/mo); Standard ₹649/location/mo annual (₹799 monthly); Professional ₹1,299; Premium ₹2,099 | Monthly or annual | "Local taxes… charged in addition" | Cloud POS with offline billing from Standard | No builder (Shopify and marketplace integrations) | Yes, batch and serial, barcode generation | Not mentioned; e-way bills yes | Restaurant POS pricing page not found |
| **Zoho Billing** | Standard ₹1,249/mo annual (₹1,499 monthly); Premium ₹2,999 (₹3,499) | Monthly or annual | Exclusive of GST | No | Customer portal, custom domain for portal | No | Add-on | Invoicing and subscriptions, not POS |
| **Gofrugal** RetailEasy, ServQuick (Chennai) | COULD NOT VERIFY: pricing page "under maintenance" with placeholders; restaurant page says "starts at INR 500 per user, per month" | Monthly or annual; per store; licence or subscription | "Inclusive of GST" (India) | Yes (RetailEasy on-premise; ServQuick iPad offline mode) | Ordering app and QR menu add-ons | Yes | Not stated | Strong local competitor; trial required for G01 |
| **Petpooja** | Base plan "₹12,000* (ex tax)"; Operations add-ons ₹20,000–30,000; Marketing add-ons ₹10,000–30,000 | Period not stated on page (COULD NOT VERIFY whether per year) | Exclusive of taxes | "Offline POS" listed, not priced | "My Website / OOW" in Marketing Growth add-on | Yes | 1,000 credits in Scale add-on | Zomato and Swiggy integrations in base plan |
| **Restroworks** (Posist) | Quote only | — | — | Not stated | Digital ordering module | Yes | — | Enterprise-leaning |
| **eZee Absolute** (Yanolja) | COULD NOT VERIFY (bot wall); third-party: from about US$24/month flat | — | — | — | Booking engine | — | — | Hotel PMS |
| **Hotelogix** | COULD NOT VERIFY (bot wall); search snippets: Freemium $0; Premium $3.99/room/month (minimum $65); Enterprise $5.99/room/month (minimum $90); Techjockey lists ₹250/₹375/₹599 per room per month with minimum billing | Monthly | — | — | Booking engine add-on from $1/room | — | — | Per-room pricing is the hotel norm |
| **Shopify** (India) | Basic ₹1,499/mo yearly (₹1,994 monthly); Grow ₹5,599 (₹7,447); Advanced ₹22,680 (₹30,164); POS Pro ₹7,000/mo per location | Monthly or yearly | Not stated | No (cloud POS app) | Yes; domain bought separately | Yes | No; Shopify help states it does not create a GST-compliant bill | Trial ₹20/month for 3 months |
| **Odoo** (India) | One App Free ₹0; Standard ₹725/user/mo yearly (₹950 monthly), first-year discount ₹580; Custom ₹1,350 (₹1,690) | Per user | Not found | Odoo POS (offline capability not verified here) | Yes (Website, eCommerce) | Yes | Yes (India localisation) | Geo-dependent pricing |
| **Zoho One** | Standard all-employee ₹1,250/user/mo annual (₹2,500 monthly), flexible user ₹3,500 (₹4,000) | Per user | "Prices do not include VAT" | No POS | Zoho Commerce included | Zoho Inventory included | Zoho Books | Suite, not a shop product |
| **ERPNext / Frappe Cloud** | COULD NOT VERIFY official pages (403); Tiny plan documented at $5/month (Mumbai region available); snippets suggest site plans from ₹410/month | Hosting-based; software is open source | Not seen | Browser POS with offline capability (feature, not price-page fact) | Website module | Yes | Yes (India compliance app) | Build-base alternative considered in ADR-001 |
| **Dukaan** | Free (4.99% per order); Starter ₹1,999/yr; Growth ₹3,999/yr; Infinity ₹39,999/yr | Yearly one-time, "includes GST", no auto-renew | Included | No | Yes; custom domain on paid plans | Paid plans | No | Per-order service fee capped ₹200 |
| **Marg ERP** | Nano ₹5,550; Basic ₹10,300; Silver ₹13,900; Gold ₹26,000, all + 18% GST, one-time; annual renewal ₹2,400–₹19,100 + GST | Perpetual + renewal | + 18% GST | Yes (Windows) | No | Yes | Not stated on price page | Strong in pharma and distribution |
| **TallyPrime** | Silver rental ₹750/mo, ₹8,100/yr; perpetual ₹22,500; Gold ₹2,250/mo, ₹24,300/yr, ₹67,500; + 18% GST | Rental or perpetual; TSS renewal ₹4,500 (Silver) | + 18% GST | Yes (Windows) | No | Yes | Yes | The accountant's default |
| **BUSY** | Basic ₹11,000; Standard ₹16,500; Enterprise ₹22,000 perpetual; subscriptions ₹5,000–₹50,000 per 360 days; excl. GST | Perpetual or 360-day subscription | Excluded | Yes (Windows) | No | Yes | Yes (Standard and above) | — |
| **QueueBuster** | Quote only | Monthly or annual | — | "Offline Mode" listed | "eStore" listed | Yes | — | — |
| **Swipe** | COULD NOT VERIFY (client-rendered); free plan with unlimited invoices confirmed; third-party: PRO ₹2,999, JET ₹4,199, RISE ₹5,499, RISE + E-Invoice ₹7,499 per user per year | Annual and monthly | — | — | BIZ plan includes online store | — | BIZ plan | — |
| **Zoho Commerce** (India) | Starter ₹99/mo annual only; Standard ₹599/mo annual (₹999 monthly) with custom domain and ONDC channel; Professional ₹1,799; Premium ₹3,499; Plus ₹4,999 | Monthly or annual | Not stated on this page | No | Yes | Premium and Plus | — | Jumpstart onboarding ₹29,999+ |

## 3. What the market already offers

- Affordable offline-capable desktop billing exists at ₹3,500 to ₹9,000 per year (myBillBook, Vyapar, Marg, Tally rental, BUSY subscriptions).
- Online stores with custom domains exist from ₹1,999 per year (Dukaan) and ₹599 per month (Zoho Commerce).
- Cloud POS with offline billing exists from ₹649 per location per month (Zoho POS).
- Restaurant POS with aggregator integrations exists (Petpooja base plan).
- Hotel PMS exists at per-room monthly pricing.

No single vendor in the table bundles an offline Windows POS, GST billing, inventory with labels, kadan ledger, a website on the customer's own domain and an online store at a small-shop price with Tamil-first support. That is the gap the hypothesis targets. It is a packaging and localisation gap, not a feature gap; each piece exists somewhere. Switching costs and trust, not features, will decide adoption.

## 4. Pricing position of our hypotheses

| Our hypothesis (to validate at G04) | Nearest comparisons | Reading |
| --- | --- | --- |
| One Lite ₹299/month (₹3,588/year) | myBillBook Plus ₹3,490/yr (no desktop), Pro ₹3,990/yr (desktop); Vyapar Desktop Silver ₹3,799/yr; Dukaan Starter ₹1,999/yr (store only) | In the market band for single-user billing; our bundle adds offline POS and a basic webpage. Margin depends on support cost, not on price level |
| One Retail ₹699/month (₹8,388/year) | myBillBook Pro Max ₹570/mo (POS and e-invoicing, no website); Vyapar Retail Pro ₹8,999/yr, or ₹3,696/yr by its POS page (POS, no website; unresolved); Zoho POS Standard ₹649/mo + Zoho Commerce Standard ₹599/mo = ₹1,248/mo for POS and store; Shopify Basic ₹1,499/mo + POS Pro ₹7,000/mo | Competitive for the bundle (POS + inventory + website + domain + store); cheaper than assembling it from two vendors |
| One Restaurant ₹999/month | Petpooja base ₹12,000 ex tax (period unverified; if per year ≈ ₹1,000/mo); Gofrugal restaurant from ₹500 per user per month | At par with the leader's base plan; aggregator integration through a partner is a must-have to compete |
| One Hotel ₹1,999/month | Hotelogix per-room pricing (unverified snippets: ₹250–599 per room per month with minimum billing ≈ ₹4,250–8,985) | Much cheaper than per-room PMS for a 15–30 room lodge; validate whether the segment values a flat price or distrusts it |

## 5. Build-base alternatives (recorded for ADR-001)

| Option | Attraction | Why not adopted now |
| --- | --- | --- |
| ERPNext (Frappe) | Open source, India GST features, browser POS with offline mode, HRMS; Mumbai hosting exists | Python and MariaDB stack outside the team's strength; the Windows POS with Tamil raster receipts, per-terminal invoice series and device integration would be custom anyway; multi-tenant SaaS economics at ₹299 per tenant unproven; upgrade coupling |
| Odoo | Broad apps, POS and website in one | Per-user pricing model and licensing constrain a resale SaaS; same customisation burden for the POS |

Re-evaluate at G10 if R1 velocity disappoints; the evaluation criteria are recorded in ADR-001.

## 6. Gaps and risks seen in competitors (opportunities for us)

1. Several leaders do not state GST treatment of their subscription price on the pricing page; we will state it plainly.
2. Hidden or unpublished pricing (Gofrugal, Restroworks, QueueBuster, Swipe) frustrates small buyers; we will publish prices.
3. Offline capability is often listed as a feature without a guarantee; we will publish a tested-printer list and a sync-integrity measure.
4. Website offerings are mostly add-ons or separate products; ours is included and published from the same data.
5. Tamil-first interface and receipts are not a stated feature of the national products checked.

## 7. Work remaining for G01 (target 2027-01-31)

| Task | Vendor | Purpose |
| --- | --- | --- |
| Hands-on trial | myBillBook Pro Max | Desktop POS behaviour offline, receipt printing, kadan features |
| Hands-on trial | Vyapar Retail Pro (desktop) | Offline billing, barcode and label flows, Tamil support; the price at checkout, ₹8,999 or ₹3,696 a year |
| Hands-on trial | Zoho POS Standard | Offline mode limits, hardware support, pricing per location |
| Demo and pricing | Gofrugal RetailEasy and ServQuick | Local benchmark; actual prices (page under maintenance) |
| Demo | Petpooja | Billing period of the ₹12,000 plan; aggregator integration terms |
| Demo or trial | ERPNext POS (Frappe Cloud trial) | Confirm the build-base assessment |
| Read-through | Hotelogix, eZee Absolute | Obtain official INR pricing by enquiry since pages block automated reading |
| Update | This document and the Research-Verification-Log | Record trial notes and corrected prices |
