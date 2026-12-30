# Multi-Tenant Architecture

Status: Draft v0 for M03 review · Owner: Founder (technical lead) · Last updated: 2026-12-30 · Decision: ADR-003

## 1. Tenancy model

```
Platform (Webshopify One)
└── Organisation  (the tenant: one business, one subscription, one GSTIN or composition status)
    ├── Branch     (a shop, a restaurant, a property; address, GST place of supply, invoice series prefix)
    │   ├── Terminal   (a registered POS device or kitchen display; owns invoice series, device keys)
    │   └── Location   (stock location: shop floor, godown, kitchen)
    ├── Site       (one website and store; one platform subdomain; zero or more custom domains)
    └── Membership (a user's role and branch scope in this organisation)
```

- A **user** is a person with a phone or email identity. A user may hold memberships in several organisations (an accountant serving many shops, a partner onboarding customers).
- An **organisation** is the unit of isolation, billing and data ownership. Business A's data is never visible to Business B.
- A **branch** carries legal and operational attributes for invoices and stock. The Lite plan has one branch; Retail up to three; Enterprise unlimited. The limit counts open branches. A branch is a place of the organisation under its GST registration and in its State; a place in another State, or one registered on its own, is another organisation (ADR-019, RC-078 to RC-080).
- A **terminal** is a device identity with its own credentials, invoice series and sync cursor.

## 2. Isolation strategy: shared database, shared schema, row-level security

Every tenant-scoped table has an `org_id` column. PostgreSQL row-level security (RLS) policies restrict every statement to the organisation set in the session, so a bug in application code cannot read or write another tenant's rows.

```sql
-- example policy applied to every tenant table
ALTER TABLE sales.bill ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.bill FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.bill
  USING (org_id = current_setting('app.org_id', true)::uuid)
  WITH CHECK (org_id = current_setting('app.org_id', true)::uuid);
```

Rules:

1. The application connects as a role without `BYPASSRLS`; migrations run as a separate owner role.
2. Every request opens a transaction and sets `app.org_id` (and `app.user_id`, `app.terminal_id`) with `SET LOCAL` before any query; the ORM client is wrapped so that no query can run without a tenant context except explicitly marked platform operations.
3. Platform-level tables (plans, tax rate catalogue, templates) have no `org_id` and are read-only to tenant sessions.
4. A test suite attempts cross-tenant reads and writes on every table and every API route; the build fails if any succeeds.
5. Indexes lead with `org_id` so RLS predicates stay cheap.
6. Which tables are fenced is checked by rule, not kept as a list: on every change CI reads the database's own catalogue and fails if a table lacks forced row-level security and a policy, unless it is one of the few named tables that belong to no single shop (people, sessions, sign-in codes, plans and roles, the migration list). Those and their reasons are in `Docs/Operations/Security-Baseline.md`, items SB-01 and SB-02 (WSO-034).
7. A table that must be found by a secret before any shop is known (a counter's registration code, a device session) is fenced as well: with no shop selected it is read as before; once a shop is selected only that shop's rows exist (migration 0009).
8. Row-level security guards what a query reads and writes; a foreign key is checked without it. Where a row of one shop names another row of that shop, the reference should carry the shop too. Batches do: every table that names a batch refers to it by shop, item and batch, and CI checks it (migration 0010, ADR-017, SB-39). The other references (an item, a supplier, a bill) do not yet; the application looks each of them up inside the shop first (ISS-048).

Why this and not alternatives:

| Option | Rejected because |
| --- | --- |
| Schema per tenant | Thousands of schemas make migrations slow and connection pooling awkward; Prisma and tooling handle it poorly at scale |
| Database per tenant | Cost and operational load for ₹299-a-month tenants; cross-tenant analytics and partner views become hard |
| Application-level filtering only | One missed `where org_id` leaks data; RLS is the safety net |

Large tenants: the shard key is `org_id`. A tenant can be moved to a dedicated database later by exporting its rows and pointing its connection routing at the new database; the code does not change.

## 3. Tenant resolution

| Entry point | How the organisation is identified |
| --- | --- |
| Public pages on `one.webshopify.in` (introduction, plans, start) | No organisation: public data only, such as the plan list and the request for a sign-in code |
| `admin-web` (the application under `/app`) | Session cookie → user → active membership (organisation switcher for multi-organisation users) |
| `pos-desktop` sync | Terminal credentials (device key pair) → terminal → branch → organisation |
| `sites-web` | Request hostname → custom hostname or platform subdomain → site → organisation (cached in Redis, invalidated on change) |
| Webhooks (payments, Cloudflare) | Provider reference stored at creation → organisation; signature verified before lookup |
| Public API (R4) | API key → organisation and scopes |

## 4. Identity and access

- Identities: phone number with OTP (SMS through a DLT-registered sender), email with password or magic link; optional TOTP for owners.
- Roles per membership: `owner`, `manager`, `cashier`, `accountant`, `staff`, later `partner`. Permissions are grouped by module and action (`sales.bill.create`, `sales.bill.void`, `inventory.stock.adjust`, `purchase.bill.create`, `ledger.report.view`). A permission that no role is given, such as `purchase.ledger.adjust` (a correction on a supplier's account, ADR-015), belongs to the owner alone. Cost prices have a permission of their own, `catalogue.cost.view` (owner, manager, accountant; OD-034): for anyone else the catalogue and stock routes answer with the cost left out.
- Branch scope: a membership lists the branches it may act on; `owner` implies all, and an empty list means every branch. A registered counter acts at its own branch. Since WSO-043 this is enforced for every route that reads or writes something kept by branch (stock, counts, purchase bills, counters), by one service that each of them asks (`BranchAccessService`, ADR-019): a list without a branch shows the caller's branches, naming another is refused, and nobody gives or changes access wider than their own. Between shops the fence is the database's row-level security (§2); between the branches of one shop it is the application's, because the database session carries the shop and not the person.
- Cashier at the POS: a local PIN unlocks the terminal; the terminal, not the cashier, holds the device credential. Manager approvals (discount above limit, void) use the manager's PIN and are logged.
- Device management: a terminal is registered with a one-time code from the admin app; it can be deactivated remotely; a deactivated terminal cannot sync and shows a locked screen while preserving unsynced bills for recovery.

## 5. Entitlements and plans

Plan → modules → features → limits (branches, terminals, products, sites, messages). Entitlements are stored per organisation with `effective_from` and `effective_to`, resolved at request time and cached. The API guard checks entitlements; the UI hides what the plan lacks and shows an upgrade path. Each organisation has one active subscription row (`core.subscription`) with the date its period ends and the date until which changes are allowed; the plan's limits are entitlement rows for the same span. A 5-day demo and a grace period are dates on these rows, not code paths (ADR-012). Plans and prices are platform data (`core.plan`, `core.plan_entitlement`, `core.plan_price`), readable by every session and changed only by migration.

## 6. Configuration layers

| Layer | Examples | Owner |
| --- | --- | --- |
| Platform | Tax rate catalogue, HSN reference, templates, message templates | Webshopify |
| Edition | Default modules and settings for Lite, Retail, Restaurant, Hotel | Webshopify |
| Organisation | GST status, invoice formats, languages, kadan rules, payment modes | Owner |
| Branch | Address, place of supply, invoice prefix, printers | Manager |
| Terminal | Printer and device bindings, quick keys layout | Cashier or manager |

Resolution is most specific wins; every layer is versioned and auditable.

## 7. Data lifecycle

- **Export**: an organisation can export all its data (bills, ledgers, products, customers) as CSV and JSON at any time; exports are produced by the worker and delivered by signed URL.
- **Retention**: documents required for tax are retained for the statutory period even after subscription ends (period confirmed in `Compliance-Requirements.md`); operational data is deleted on request after the retention window; retention rules are configuration with effective dates.
- **Deletion requests (DPDP)**: customers of a shop may ask the shop to erase their personal data; the product provides the shop a tool to anonymise a customer record while preserving the tax documents.
- **Suspension**: a lapsed subscription moves to read-only, then to export-only, then to deletion per the published schedule; POS billing continues through a grace period so a shop never loses a day of trading over a payment delay. A 5-day demo that ends becomes read-only in the same way; how long its data is kept is OD-024.
- **Backups** contain all tenants, encrypted; single-tenant restore is a logical export from a restored snapshot into the live database with a documented runbook.

## 8. Fairness and limits

Per-organisation rate limits on the API; per-tenant job queues with fair scheduling in BullMQ; PostgreSQL statement timeouts; report queries run against materialised views or a replica, never against the primary at peak billing hours.

## 9. Testing

- Isolation suite (every table, every route, every role) in CI.
- Property tests for entitlement resolution.
- Contract tests for tenant resolution from hostname, including unknown and deactivated hostnames.

## Platform rows with tenant additions (since WSO-025)

Some reference data is the same for every shop and maintained by migrations: units of measure, GST tax classes and their effective-dated rates. These tables carry a nullable `org_id`: platform rows have `org_id IS NULL`; a shop may add its own rows alongside (a house unit, a local tax class). The policy on such a table reads `org_id IS NULL OR org_id = current organisation` and writes `org_id = current organisation`, so the application can never change a platform row and a shop never sees another shop's additions. `tax.tax_rate` has no `org_id` of its own and inherits the rule through its class. Tenant tables (`category`, `product`, `variant`, `barcode`) keep the plain organisation policy.
