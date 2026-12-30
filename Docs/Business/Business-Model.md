# Business Model

Status: Draft for founder review (G04) · Owner: Founder · Last updated: 2026-12-30

## 1. Summary

Webshopify One earns recurring subscription revenue per outlet from Indian small businesses, plus usage-based revenue (messaging, integrations) and one-time services (onboarding, website design, data migration). Customers are acquired directly in Tamil Nadu first and through local partners who earn recurring commission. Costs are a shared cloud platform, support and onboarding effort, partner commissions and the product team.

## 2. Customer segments and offers

| Segment | Offer | Entry and expansion |
| --- | --- | --- |
| Maligai kadai and micro shops | One Lite | Enters on billing and kadan; expands to Retail when it wants a website or labels |
| Departmental and specialty stores | One Retail (R1), Retail 1.1 for multi-counter | Enters on POS, inventory and website; expands with counters and branches |
| Restaurants, cafes, bakeries | One Restaurant (R2) | Enters on KOT and QR ordering; expands with aggregator integration |
| Small hotels and lodges | One Hotel (R3) | Enters on front desk and direct booking; expands with channel manager |
| Partners (service centres, accountants, dealers) | Partner programme (R4 portal; manual before) | Recurring commission and hardware margin |

## 3. Revenue streams

| Stream | Nature | Status |
| --- | --- | --- |
| Subscriptions per outlet | Recurring, annual or monthly | Core; prices are hypotheses (`Pricing-Strategy.md`) |
| Add-ons (counters, branches, domains, branded apps) | Recurring | Hypotheses |
| Usage (WhatsApp, SMS, aggregator pass-through, e-invoice credits) | Variable, billed at cost plus margin | R1 for SMS and WhatsApp links (free), R2 and R4 for the rest |
| Services (onboarding, migration, website design, GS1 assistance) | One-time | From alpha; priced per order |
| Hardware | Sold by partners; Webshopify earns no hardware margin in R1 (decision OD) | Partner revenue |

## 4. Cost structure

| Cost | Basis (verified where marked) | Notes |
| --- | --- | --- |
| Cloud platform | About $190 + GST per month at pilot scale on an India-region provider (verified prices in `Technology-Stack.md` §3); grows step-wise with subscribers | Shared across all tenants |
| Messaging | WhatsApp utility ₹0.115 + GST, SMS ₹0.11–0.25 + GST, DLT registration about ₹5,900 per operator (verified) | Passed through or usage-billed |
| Payment collection on subscriptions | About 2% + GST on the fee (verified gateway pricing) | — |
| Custom hostnames | $0.10 per hostname beyond 100 (verified) | Negligible |
| Code signing, domains, tooling | OV certificate about $350–700 per year plus token; platform domains; CI minutes | Fixed, small |
| Support and onboarding | Hours per subscriber (assumptions in `Pricing-Strategy.md` §4) | The deciding variable for the entry plan |
| Partner commission | Hypothesis 20% recurring | — |
| Product team | `[TBD: monthly team cost]`; roadmap assumes founder plus two developers from April 2027, part-time designer, one field person from August 2027 (OD-006) | Fixed; not covered by early subscriptions |
| Hardware lab | About ₹75,000–90,000 one-time for M01 (indicative, `Hardware-Compatibility.md` §9) | One-time |
| Compliance and professional fees | Chartered accountant review (OD-014), later payroll professional; ISO 27001 or SOC reports only if direct aggregator certification is pursued (R4) | — |

## 5. Unit economics (illustrative, not a forecast)

From `Pricing-Strategy.md` §4: contribution per subscriber per month at 500 subscribers with guided onboarding and 15 to 30 minutes of support is about ₹56 (Lite) and ₹223 (Retail); at 1,000 subscribers about ₹97 and ₹284. Below about 500 subscribers both plans lose money per subscriber because shared infrastructure and assisted onboarding dominate.

Covering the team: with a blended contribution of ₹200 per subscriber per month (a mix of Lite and Retail at scale), each ₹1,00,000 of monthly team cost needs about 500 paying subscribers. `[TBD: insert the real team cost from OD-006 to compute the break-even subscriber count]`.

The December 2026 draft's simulator (185 subscriptions, ₹1,09,815 monthly recurring revenue, "₹65,889 surplus" at a 40% cost ratio) excluded development, acquisition and support effort; it is kept only as an illustration of plan mix and must not be used for planning.

## 6. Key metrics

| Metric | Why | Target set at |
| --- | --- | --- |
| Paying outlets, by plan | Revenue base | G04 (first year), G11 |
| Demo accounts started and the share that become paying | Whether the 5-day demo sells the product (OD-023) | G04, G11 |
| Monthly recurring revenue and its growth | Health | G11 |
| Contribution per subscriber | Entry-plan viability | G04 |
| Support hours per subscriber per month | The cost driver | G04 |
| Onboarding hours per new subscriber | Automation progress | M11 |
| Churn at 3, 6, 12 months | Retention | G11 |
| Billing share in pilot shops | Product fit | M07, M11 |
| Partner-sourced share of new subscribers | Channel health | G11 |

## 7. Risks to the model

1. Support demand from first-time software users exceeds the model; mitigation: Tamil help videos, WhatsApp support, partner-led onboarding, self-serve setup wizard (M11).
2. Price competition from established billing apps with deep discounts; mitigation: bundle value (website, store, kadan) and local service, not price cuts below the §4 floor.
3. A UPI MDR regime arriving changes merchants' costs and expectations of the POS; mitigation: configurable fee schedules and analytics (already designed).
4. Messaging costs if customers expect free WhatsApp receipts; mitigation: free click-to-chat links, usage billing for automated messages, clear plan text.
5. Team cost not covered until several hundred subscribers; mitigation: services revenue in the first year, staged hiring (OD-006), and a decision at G04 on whether to start with Retail-only pricing.

## 8. What G04 must confirm

Accepted price points per segment from interviews; the support-hour assumption from pilot observation; the partner commission rate; whether One Lite ships at launch; the team cost and hence the break-even subscriber count.
