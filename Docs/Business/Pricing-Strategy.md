# Pricing Strategy

Status: Hypotheses for validation at G04 (2027-02-28) · Owner: Founder · Last updated: 2026-12-30

Owner's direction of 2026-12-30 (OD-007): start with One Retail only, ₹699 a month or ₹6,999 a year, + GST; One Lite is held back. ₹699 is the figure to test in the interviews; approval stays planned by 2027-02-28.

Nothing here is a price list. Every number is a hypothesis until interviews (G02), the support-cost model (this document, §4) and the owner's decision (OD-007) confirm it.

## 1. Pricing principles

1. **Per outlet, not per user.** A shop understands one price for one counter; staff logins are included.
2. **Published and plain.** Prices, GST treatment and what is included are shown on the website; several competitors hide prices or omit GST (see `Competitor-Analysis.md` §6).
3. **Annual by default, monthly available.** Indian billing software sells annual licences with large displayed discounts; we offer annual with about two months free and a monthly option at the list price.
4. **Subscription covers software and standard support.** Hardware, domain registration, payment gateway charges, messaging usage and GST are separate and visible.
5. **The entry plan must be profitable at scale**, or it does not exist. The model in §4 says what "scale" means.

## 2. Price hypotheses (from the December 2026 draft, positioned against verified competitor prices)

| Plan | Monthly list (hypothesis) | Annual (hypothesis, about two months free) | Includes | Nearest competitor references (verified 2026-12-29) |
| --- | --- | --- | --- | --- |
| One Lite | ₹299 | ₹2,999 | One counter, offline POS, GST billing, basic inventory, kadan ledger, basic business webpage on a platform subdomain, owner dashboard | myBillBook Plus ₹3,490/year (no desktop app), Pro ₹3,990/year (desktop); Vyapar Desktop Silver ₹3,799/year; Dukaan Starter ₹1,999/year (store only) |
| One Retail | ₹699 | ₹6,999 | Everything in R1: advanced POS, barcode and QR inventory, labels, purchases, full kadan and CRM, finance and GST reports, website on own domain, online store, up to 3 branches, 1 counter per branch | myBillBook Pro Max from ₹570/month (POS, e-invoicing, no website); Vyapar Retail Pro desktop ₹8,999/year by its plan data, but ₹308/month billed annually on its POS page (unresolved, see below); Zoho POS Standard ₹649 + Zoho Commerce Standard ₹599 per month for POS plus store; Shopify Basic ₹1,499 + POS Pro ₹7,000 per month |
| One Restaurant | ₹999 | ₹9,999 | Retail core plus tables, KOT, KDS, captain app, QR menu, recipes, food ordering website | Petpooja base plan ₹12,000 ex tax (billing period not stated); Gofrugal restaurant "from ₹500 per user per month" |
| One Hotel | ₹1,999 | ₹19,999 | Restaurant plus PMS, front desk, rooms, booking website, housekeeping, room charges | Hotelogix per-room pricing (unverified snippets ₹250–599 per room per month with minimum billing); eZee Absolute unverified |

**Vyapar Retail Pro, two prices.** Vyapar's own plan data of 2026-12-29 says ₹8,999 a year (desktop). Its page `vyaparapp.in/free/pos-billing-software` says ₹308 a month, billed annually, + 18 % GST, which is ₹3,696 a year; read there again on 2026-12-31. The page gives the Gold plan the same ₹308, so one of the two may be a mistake of the page; that is a guess. The price at Vyapar's checkout settles it. It matters: One Retail at ₹6,999 a year is below the first figure and nearly twice the second.

Add-ons (hypotheses): extra counter ₹199 per month; extra branch ₹299 per month; custom domain for Lite ₹99 per month (included in Retail and above); premium website design one-time `[TBD]`; assisted onboarding and data migration one-time `[TBD]`; branded customer app `[TBD]` per month; WhatsApp and SMS usage at cost plus a small margin; aggregator integrator fee passed through at cost; domain registration at registrar cost plus a fixed fee; GS1 barcode assistance fee `[TBD]`.

GST: prices are shown exclusive of GST with the GST-inclusive figure beside them (decision OD-007).

Demo and sign-up (OD-023, 2026-12-30): every plan is tried through a free 5-day demo that a shop starts itself at `one.webshopify.in`; a paid account is the same account after a confirmed payment. The figures above are hypotheses on this page only. A price reaches the product as a dated row in the plan catalogue after OD-007 approves it, and the pricing page shows no price before that (ADR-012).

## 3. What the interviews must find out (G02 → G04)

For each segment: the price at which the concept is "too cheap to trust", "fair" and "too expensive"; monthly versus yearly preference; what they pay today; which three features would make them switch. Method in `Docs/Research/Customer-Interview-Plan.md` §4 G and §6.

## 4. Support-cost and margin model (the test the entry plan must pass)

Inputs verified in `Docs/Architecture/Technology-Stack.md` §3–4 and `Docs/Research/Compliance-Requirements.md` §7; assumptions are marked.

| Cost line | Basis | Per subscriber per month |
| --- | --- | --- |
| Shared infrastructure | About $190 + GST per month at pilot scale (≈ ₹21,500 at the ₹96 per dollar implied by an Indian provider's page on 2026-12-29); divided by active subscribers | ₹215 at 100 subscribers; ₹43 at 500; ₹22 at 1,000 |
| Support time | Assumption: ₹400 per loaded support hour in Tamil Nadu `[TBD: actual]` | 0.5 h = ₹200; 0.25 h = ₹100; 0.2 h = ₹80 |
| Onboarding time, amortised over 12 months | Assumption: assisted onboarding 3 h (₹1,200) versus self-serve with a guided setup 1 h (₹400) | ₹100 assisted; ₹33 self-serve |
| Partner commission | Hypothesis: 20% of subscription recurring | ₹60 on ₹299; ₹140 on ₹699 |
| Subscription collection fee | About 2% + 18% GST on the fee | ₹7 on ₹299; ₹16 on ₹699 |
| Messaging | WhatsApp utility ₹0.115 + GST per message; SMS ₹0.11–0.25 | **Excluded from plans**: a shop sending one WhatsApp receipt per bill at 300 bills a day would cost about ₹1,035 a month, more than the Lite price. Receipts are shared by free click-to-chat links; automated messaging is usage-billed |
| Custom hostname | $0.10 beyond the first 100 | ≈ ₹10 |

Not worked in yet: the decisions of 2026-12-30 change two inputs. Razorpay's fee on a subscription of ₹699 + GST is about ₹24, not ₹16 (OD-009), and the hosting chosen for the first paying shops costs $61.65 a month, not $190, on a smaller server (OD-008).

**One Lite at ₹299:**

| Scenario | Subscribers | Support h/month | Onboarding | Contribution per subscriber |
| --- | --- | --- | --- | --- |
| Pilot | 100 | 0.5 | Assisted | 299 − (215 + 200 + 100 + 60 + 7) = **−₹283** |
| Early growth | 500 | 0.25 | Self-serve | 299 − (43 + 100 + 33 + 60 + 7) = **₹56** (19%) |
| Scale | 1,000 | 0.2 | Self-serve | 299 − (22 + 80 + 33 + 60 + 7) = **₹97** (32%) |

**One Retail at ₹699:**

| Scenario | Subscribers | Support h/month | Onboarding | Contribution per subscriber |
| --- | --- | --- | --- | --- |
| Pilot | 100 | 1.0 | Assisted (5 h) | 699 − (215 + 400 + 167 + 140 + 16 + 10) = **−₹249** |
| Early growth | 500 | 0.5 | Guided (2 h) | 699 − (43 + 200 + 67 + 140 + 16 + 10) = **₹223** (32%) |
| Scale | 1,000 | 0.4 | Guided | 699 − (22 + 160 + 67 + 140 + 16 + 10) = **₹284** (41%) |

Reading: the entry plan loses money until roughly 500 subscribers with self-serve onboarding and support held near 15 minutes per shop per month. That is the condition G04 must accept or the plan changes (higher price, fewer inclusions, or Lite only through partners who carry support). The contribution margins above exclude the development team and customer acquisition; `Docs/Business/Business-Model.md` §4 covers those.

## 5. Decisions this document needs

| Decision | Options | Owner decision |
| --- | --- | --- |
| Keep One Lite at ₹299 | Keep with the §4 conditions; raise to ₹399; make Lite partner-only; drop Lite and start at Retail | Direction 2026-12-30: start at Retail, Lite held back (OD-007; approval at G04) |
| GST display | Exclusive with inclusive beside it; inclusive only | OD-007 |
| Partner commission | 15%, 20%, 25% recurring; first-year only versus lifetime | OD-007 |
| Early-adopter pricing | Lifetime discount, fixed-term discount, none | OD-018 |
| Annual discount | Two months free; 20%; none | OD-007 |
| Demo length | Five days | Decided: OD-023 (2026-12-30) |
| End of a demo, how long its data is kept, grace days after a paid period | Proposals in ADR-012 | OD-024 |

## 6. Hardware and services pricing

Webshopify publishes the tested-model list (`Docs/Research/Hardware-Compatibility.md`) and indicative kit costs; partners sell and install hardware at their prices. Services (website design, data migration, GS1 assistance, on-site training) are priced per order and kept out of the subscription so the subscription margin stays visible.
