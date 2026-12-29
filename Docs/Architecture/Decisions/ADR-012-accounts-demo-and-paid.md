# ADR-012 — Accounts: plans as data, a 5-day demo, paid periods, read-only at the end

Status: Accepted for the demo path (OD-023, 2026-12-30); the proposals marked below wait for OD-024; the paid path waits for OD-007 and OD-009 · Date: 2026-12-30 · Deciders: Founder

## Context

The owner decided on 2026-12-30 (OD-023) that a visitor to the entry site can create a 5-day demo account or a paid account. Earlier documents spoke of a "trial" without a length and placed self-serve sign-up in M11.

What already exists and must be respected:

- Limits are entitlement rows per organisation with effective dates (`core.entitlement`, WSO-021), and the architecture asks that trials and grace periods need no special code (Multi-Tenant-Architecture §5).
- A lapsed subscription moves to read-only, then export-only, then deletion; the billing counter keeps billing through a grace period (Multi-Tenant-Architecture §7, AC-ADMIN-005).
- Plan names and prices are hypotheses until the owner approves them (OD-007). The payment partner is undecided (OD-009). The repository never states a price as fact.

## Decision

1. **The catalogue is data.** `core.plan` (code, kind `demo` or `paid`, names in both languages, status `draft`, `published` or `retired`, demo length, grace days), `core.plan_entitlement` (the limits a plan grants) and `core.plan_price` (amount per billing period with effective dates and the owner decision that approved it). They are platform tables: every session may read them, only a migration may change them.
2. **Only the demo plan is seeded.** `DEMO`: five days, with the limits new organisations already received (three branches, one counter per branch, ten people, own domain and online orders switched on). Paid plans and prices are inserted when OD-007 approves them. No price lives in seed data.
3. **A subscription records what an organisation has and until when.** `core.subscription`: plan, kind, billing period, `period_start`, `period_end`, and `access_until` (the period end plus the plan's grace days). One active row per organisation; earlier rows stay as history.
4. **Every new organisation starts as a 5-day demo.** Creation writes the subscription and the plan's entitlement rows, all ending at `access_until`, in the same transaction as the organisation. No payment detail is asked for.
5. **One demo per person.** `core.user.demo_started_at` is set when a person's demo organisation is created; a second attempt is refused.
6. **Access is worked out, never stored.** A pure function, `accountAccess(subscription, now)` in `@webshopify-one/contracts`, returns `full`, `grace` or `read_only` with the reason and the days left. The API, the application and later the billing counter use the same function, so they cannot disagree.
7. **Read-only means changes stop and everything else works.** The API refuses requests that change an organisation's data with `403 ACCOUNT_READ_ONLY` and the reason (`DEMO_ENDED` or `SUBSCRIPTION_LAPSED`). Sign-in, sign-out, viewing, a person's own profile and the subscription routes keep working, so the owner can always see the data and upgrade. **Taking access away also keeps working**: a counter can be deactivated and a person suspended, so a lost counter PC or a departed employee can be cut off whatever the state of the account. Giving access back is a change and waits for a plan.
8. **A paid plan is activated by a confirmed payment, in one transaction.** Checkout creates a `core.payment_intent` with the amount taken from the price in force. The confirmation marks the intent succeeded once only, closes the current subscription (a demo becomes `converted`), opens the paid subscription for the period and replaces the entitlement rows.
9. **The payment provider is a port.** `none` (the default: no paid plan can be bought), `test` (development and CI, refused in production, like the console sender for sign-in codes) and, after OD-009, the gateway adapter: a hosted payment page, a signed webhook, and a platform table that maps the gateway's reference to the organisation so the webhook can be applied without a session. Card and UPI details never reach our servers.
10. **A switch closes sign-up.** `SIGNUP_MODE=closed` refuses new organisations while existing ones keep working (OD-025).

## Proposals that wait for the owner (OD-024)

| Question | Used until decided |
| --- | --- |
| What happens when the demo ends | Read-only at once; no grace |
| How long an ended demo's data is kept, and the notice before deletion | Kept; nothing is deleted automatically |
| A second business for the same person | Refused; one demo per mobile number |
| What a paid sign-up is before the payment is confirmed | A 5-day demo, so an abandoned payment still leaves a working account |
| Grace after a paid period ends; how long the counter bills after that | Zero grace days in the plan row; the counter's own window arrives with sync (M07) |

## Not part of this decision

GST invoices to subscribers, renewals, reminders and failed-payment handling (F-ADMIN-011, M11); the export-only state and the deletion schedule (OD-024); the opening date of public sign-up (OD-025); legal texts (OD-026).

## Alternatives considered

- **Entitlement rows only, no subscription table.** Rejected: nothing would record what was bought and for which period, and billing needs exactly that.
- **A stored account state updated by a scheduled job.** Rejected for now: it needs a scheduler and can drift from the dates. A state worked out from the dates cannot. `core.organisation.status` stays for operator actions such as suspension.
- **Separate code paths for demo and paid.** Rejected: a demo is a plan with a length and no price; a grace period is a number on the plan.

## Consequences

- Multi-Tenant-Architecture §5 is refined: the demo and the grace period are dates on the subscription and entitlement rows; no plan has its own code path.
- The dashboard shows the days left; the subscription page shows the plan and, once plans are published, how to pay.
- A test plan and the test provider let CI prove the paid path end to end before any real price or gateway exists.
