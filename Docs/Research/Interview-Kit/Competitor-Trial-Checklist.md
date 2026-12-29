# Competitor Trial Checklist (G01)

Status: Draft for founder approval · Owner: Founder · Last updated: 2026-12-29 · Gate: G01 (target 2027-01-31) · Source: `Docs/Research/Competitor-Analysis.md` §7

Purpose: replace published-price knowledge with hands-on evidence for the vendors that matter most to R1, R2 and R3. Verified published prices (2026-12-29) are already in `Competitor-Analysis.md` §2; this checklist records what the products actually do.

## Rules

- Sign-ups need the owner's phone number and OTP, and some vendors ask for a GSTIN or business name: the owner creates each account personally. Do not use interviewees' details.
- Observe published behaviour only; do not decompile, scrape or probe vendor systems.
- Screenshots and exports from trials are stored under `Docs/Research/Interview-Kit/private/competitor-trials/<vendor>/` (ignored by git), never in the public repository; only the summary table below is published.
- Record the price actually charged or quoted, with GST shown, from the invoice or quote, not from the marketing page.

## Vendors and routes

| Vendor and plan | Route | Why it matters |
| --- | --- | --- |
| myBillBook Pro Max | 7-day trial via the mobile app, then desktop app | Closest bundle to One Lite / Retail (desktop POS, e-invoicing); verify offline behaviour and kadan |
| Vyapar Retail Pro (desktop + mobile) | 7-day trial | Windows desktop POS; barcode and label flows; Tamil support |
| Zoho POS Standard | 15-day trial | Cloud POS with offline billing claim; hardware support; per-location pricing |
| Gofrugal RetailEasy and ServQuick | Demo request (pricing page under maintenance) | Chennai competitor with on-premise retail POS and restaurant cloud POS; obtain actual prices |
| Petpooja | Demo request | Restaurant leader; confirm whether the ₹12,000 base plan is per year per outlet; aggregator integration terms |
| ERPNext (Frappe Cloud trial) | Trial site | Build-base comparison for ADR-001; POS offline mode; GST features |
| Hotelogix, eZee Absolute | Pricing by enquiry (pages block automated reading) | Hotel PMS price per room in INR for One Hotel positioning |

## What to test (each vendor where applicable)

| # | Test | How | Record |
| --- | --- | --- | --- |
| T1 | Offline billing | Disconnect the network; bill 10 items; print; reconnect | What worked offline, what failed, how sync behaved, any duplicate or lost bill |
| T2 | Tamil receipt | Set a Tamil product name and shop name; print on a thermal printer | Native Tamil, raster, or unsupported; legibility |
| T3 | Barcode and label flow | Scan EAN; create an internal barcode for a loose item; print a 50×25 label | Steps, supported printers, label fields available |
| T4 | Kadan (credit) | Sell on credit; record a receipt; view a statement; send a reminder | Features present; limits; reminder channel and cost |
| T5 | GST documents | Issue a tax invoice and a bill of supply (composition mode); check HSN digits and numbering | Compliance of the formats; series handling |
| T6 | Website and online store | Publish a store; connect a custom domain | Time taken; included or paid; domain support |
| T7 | Onboarding time | From sign-up to first printed bill with 20 products imported | Minutes; where it got stuck |
| T8 | Actual price | Reach the payment page or obtain a quote | Price, period, GST shown or not, add-ons needed |
| T9 | Support | Ask one question through the vendor's channel | Channel, response time, language |
| T10 | Hardware | Printer and scanner models the product lists or auto-detects | List |

## Results table (fill one row per vendor)

| Vendor | Plan tested | Price incl. GST (evidence) | T1 offline | T2 Tamil receipt | T3 barcode/label | T4 kadan | T5 GST docs | T6 website/domain | T7 onboarding (min) | T9 support | Strengths | Gaps for our segment | Evidence folder |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| myBillBook | Pro Max | | | | | | | | | | | | private/competitor-trials/mybillbook |
| Vyapar | Retail Pro | | | | | | | | | | | | private/competitor-trials/vyapar |
| Zoho POS | Standard | | | | | | | | | | | | private/competitor-trials/zoho-pos |
| Gofrugal | RetailEasy / ServQuick | | | | | | | | | | | | private/competitor-trials/gofrugal |
| Petpooja | Base | | | | | | | | | | | | private/competitor-trials/petpooja |
| ERPNext | Frappe Cloud trial | | | | | | | | | | | | private/competitor-trials/erpnext |
| Hotelogix | enquiry | | | | | | | | | | | | private/competitor-trials/hotelogix |
| eZee Absolute | enquiry | | | | | | | | | | | | private/competitor-trials/ezee |

## G01 exit

G01 passes when: every row above is filled or marked "could not obtain" with the reason; `Competitor-Analysis.md` §2 and §4 are updated with the trial findings and corrected prices; the differentiation hypothesis in `Product-Vision.md` §4 is restated with evidence or revised; the verification log gains a row per corrected price.
