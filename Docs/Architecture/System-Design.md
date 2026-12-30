# System Design: how Webshopify One works, end to end

Status: Draft v1 for owner review; the entry site and accounts described here are built (WSO-028) · Owner: Founder (technical lead) · Last updated: 2026-12-30 · Decisions: OD-022, OD-023, ADR-011, ADR-012

This is the map of the whole system: where a person arrives, how an account is created, what happens when a demo ends, how the billing counter and the shop's website connect, and where the data lives. Each part links to the document that holds its detail. Every part carries its state: **Built** (in the repository with tests), **In progress**, **Blocked** (waits for an owner decision) or **Planned** (with its milestone).

The two owner decisions of 2026-12-30 shape it:

- **OD-022.** `one.webshopify.in` is the product's home. The introduction, sign-in and the application all start there.
- **OD-023.** A visitor can create a **5-day demo account** or a **paid account** there, without talking to anyone.

## 1. The system on one page

```mermaid
flowchart LR
  subgraph People
    V[Visitor]
    O[Owner or manager]
    C[Cashier]
    A[Accountant]
    S[Shopper]
  end
  subgraph Entry["one.webshopify.in"]
    PUB[Entry site: introduction, plans, start]
    APP[Application under /app]
    API[API under /api/v1]
  end
  POS[Windows billing counter]
  SITES[Shop websites on their own hosts]
  subgraph Platform
    DB[(PostgreSQL with row-level security)]
    Q[(Valkey: cache and job queue)]
    W[Worker]
    FS[(Object storage)]
  end
  subgraph Outside
    CF[Cloudflare]
    SMS[SMS provider for sign-in codes]
    PG[Payment gateway]
  end
  V --> PUB
  PUB --> APP
  O --> APP
  A --> APP
  APP --> API
  C --> POS
  POS -- sync --> API
  S --> SITES
  SITES --> API
  API --> DB
  API --> Q
  W --> DB
  W --> Q
  W --> FS
  API --> SMS
  API <--> PG
  CF --> Entry
  CF --> SITES
```

One sentence per box:

| Part | What it does | State |
| --- | --- | --- |
| Entry site | Introduces the product in Tamil and English, shows the plans, starts an account | Built (WSO-028) |
| Application | Where the owner, manager and accountant work: dashboard, counters, people, products, stock, subscription | Built for these areas (WSO-022 to WSO-026); billing, customers and reports follow |
| API | Every rule and every piece of data goes through it | Built for the areas above |
| Windows billing counter | Bills at the shop, with or without internet | Planned (M07); its registration and cashier PIN are built |
| Shop websites | Each shop's own site and online store | Planned (M08, M09) |
| Worker | Background work: reports, notifications, exports | Planned; a placeholder exists |
| PostgreSQL | One database for all shops, each shop walled off by row-level security | Built |
| Cloudflare, SMS, payment gateway | Outside services | Chosen with OD-008, the SMS sender registration and OD-009 |

## 2. Hosts and addresses

| Host | Serves | Decision |
| --- | --- | --- |
| `one.webshopify.in` | The product: entry site, sign-in, application and API | OD-022, ADR-011 |
| `www.webshopify.in` | The Webshopify India corporate website (separate repository); it links to the product | — |
| `<shop>.<zone for customer websites>` | A shop's website the moment it signs up | OD-011 pending; a dedicated zone is recommended |
| `www.<shop>.in` and other customer domains | The same website on the shop's own domain | ADR-005 |

Addresses on `one.webshopify.in`:

| Path | For | Signed in? | Search engines |
| --- | --- | --- | --- |
| `/` (English), `/ta` (Tamil) | Introduction: what the product does and how the demo works | No | Indexed; each page names the other language with `hreflang` |
| `/pricing`, `/ta/pricing` | Plans. A price appears only after the owner approves it (OD-007) | No | Indexed |
| `/start` | Choose: 5-day demo or paid plan | No | Not indexed |
| `/sign-in` | Sign in with a one-time code sent to the mobile number | No | Not indexed |
| `/setup` | Name the shop, GST status, language | Yes | Not indexed |
| `/app` | Dashboard | Yes | Not indexed |
| `/app/terminals`, `/app/users`, `/app/products`, `/app/products/import`, `/app/stock`, `/app/subscription` | Counters, people, products, import, stock, plan and payment | Yes | Not indexed |
| `/api/v1/…` | The API for the application, the billing counter and later the phone apps | By cookie or token | Not indexed |
| Any other address | A page that says the address does not exist, with a way back home | No | Answered with HTTP 404; not indexed |

Language: the public pages have one address per language, because a search engine needs an address to index. The rules, in order:

1. An address that names a language shows that language: `/ta` is always Tamil.
2. The root address `/` follows the device: a language chosen earlier on this device, otherwise the browser's languages. A device that prefers Tamil is taken to `/ta`.
3. The language link in the header goes to the other address and is remembered on the device, so `/` does not send the person back.
4. Inside the application the language is the person's preference and follows them to any device (WSO-022). Reading a page in the other language does not change it; using a language control does.

How search engines are kept out of everything that is not public: the four public pages are complete HTML with a canonical address and `hreflang` links; every other page is sent with the header `X-Robots-Tag: noindex, nofollow`, carries the same instruction in the page, and `robots.txt` keeps crawlers out of `/app`, `/setup` and `/api`. `sitemap.xml` lists the four public addresses with their language pairs.

One known rough edge: rule 2 runs in the browser, so a Tamil browser opening `/` sees the English page for a moment before `/ta` appears. Deciding it at the gateway from the `Accept-Language` header removes that moment (launch checklist, item 13).

## 3. How a request travels

```mermaid
flowchart TB
  B[Browser, billing counter or phone] --> CF[Cloudflare: DNS, TLS, firewall]
  CF --> GW[Gateway: NGINX]
  GW -- "one.webshopify.in, /api/v1" --> API[api: NestJS]
  GW -- "one.webshopify.in, everything else" --> WEB[admin-web: Angular]
  GW -- "shop hosts and customer domains" --> SITES[sites-web: Angular]
  WEB -- same origin --> API
  SITES --> API
  API --> DB[(PostgreSQL)]
```

Who the API thinks is calling:

| Caller | How it is recognised | What it may touch |
| --- | --- | --- |
| Visitor | Nothing | Public pages, the plan list, asking for a sign-in code |
| Signed-in person | Session cookie that belongs to `one.webshopify.in` only | The organisations they are a member of, within their role |
| Billing counter | Device token issued at registration | Its own organisation and branch |
| Payment gateway | Signature on the confirmation | The payment it confirms |

Every database transaction carries the organisation's id, and PostgreSQL itself refuses rows of any other organisation (ADR-003). Detail: `Multi-Tenant-Architecture.md`, `Security-Architecture.md`.

The web server answers only for host names it knows. `one.webshopify.in` is built in; any other name (a staging host, or `localhost` for a health check) is listed in the setting `NG_ALLOWED_HOSTS`. A request for any other host gets HTTP 400. The gateway must therefore pass the visitor's `Host` header through unchanged.

## 4. From visitor to a working shop: the 5-day demo

```mermaid
sequenceDiagram
  autonumber
  actor V as Visitor
  participant E as Entry site
  participant A as API
  participant D as Database
  participant M as SMS provider
  V->>E: Opens one.webshopify.in
  V->>E: Chooses "Start a 5-day demo"
  E->>A: POST /auth/otp/request (mobile number)
  A->>M: Send the six-digit code
  V->>E: Types the code
  E->>A: POST /auth/otp/verify
  A->>D: Create or find the person, open a session
  A-->>E: Session cookie
  V->>E: Shop name, GST status, language
  E->>A: POST /organisations
  A->>D: Organisation, main branch, owner, demo subscription (5 days), limits, audit row
  A-->>E: Created
  E-->>V: Dashboard at /app showing "5 days left"
```

Rules:

1. **No payment detail is asked for a demo.** A mobile number and a shop name are enough.
2. **The demo is the whole product within demo limits**: three branches, one counter per branch, ten people. The limits are rows in the plan catalogue, not code.
3. **One demo per mobile number** (proposal 3 in OD-024).
4. **The sign-in code** has six digits, lives ten minutes, allows five tries, and a number can ask for five codes an hour.
5. **Sign-up can be closed** with one switch while existing accounts keep working (OD-025).

State: Built (WSO-028), and exercised end to end in Tamil and in English by the browser suite: introduction, start page, sign-in, shop setup, a dashboard that shows "Demo: 5 days left". What a visitor reads on the introduction is limited to what the demo does today; everything else is listed separately as in development.

## 5. The life of an account

```mermaid
stateDiagram-v2
  [*] --> Demo: organisation created
  Demo --> Paid: payment confirmed
  Demo --> ReadOnly: five days pass
  ReadOnly --> Paid: payment confirmed
  Paid --> Grace: period ends
  Grace --> Paid: payment confirmed
  Grace --> ReadOnly: grace days pass
  ReadOnly --> ExportOnly: schedule in OD-024
  ExportOnly --> Closed: schedule in OD-024
  Closed --> [*]
```

| State | Sign in | See data | Change data | What the owner sees |
| --- | --- | --- | --- | --- |
| Demo | Yes | Yes | Yes | "Demo: N days left" with a link to the plans |
| Paid | Yes | Yes | Yes | The plan and the date it runs to |
| Grace | Yes | Yes | Yes | "Payment is due" with the days left |
| Read-only | Yes | Yes | No | "Your demo has ended" or "Your plan has lapsed", and how to continue |
| Export-only, Closed | Planned with OD-024 | | | |

A renewal confirmed before a paid period ends simply moves the end date forward; the account stays in Paid.

One exception to "no changes" in a read-only account: taking access away always works. The owner can deactivate a counter and suspend a person, so a lost counter PC or a departed employee can be cut off at any time. Giving access back is a change like any other.

How the system knows: each organisation has one active **subscription** row with the date its period ends and the date until which changes are allowed. One small function turns that row and the clock into the state above; the API, the application and later the billing counter all use the same function, so they cannot disagree. Nothing has to run at midnight for a demo to end. Detail: ADR-012.

What is still the owner's to decide (OD-024): how long an ended demo's data is kept, the days of grace on paid plans, and how long the billing counter keeps billing after a plan lapses (AC-ADMIN-005). Until then: read-only at the end of the demo, nothing deleted automatically, zero grace days.

## 6. Paid accounts

```mermaid
sequenceDiagram
  autonumber
  actor O as Owner
  participant P as Application
  participant A as API
  participant G as Payment gateway
  participant D as Database
  O->>P: Chooses a plan and a period
  P->>A: POST /subscription/checkout
  A->>D: Payment intent (plan, period, amount from the price in force)
  A->>G: Create the order
  A-->>P: Where to pay
  O->>G: Pays by UPI or card on the gateway's page
  G->>A: Signed confirmation
  A->>A: Verify the signature, find the intent
  A->>D: One transaction: intent succeeded, demo converted, paid subscription, limits, audit row
  P->>A: GET /subscription
  A-->>P: Paid plan active until the period end
```

Rules:

1. **A plan is offered only when three things are true**: the plan is published, a price is in force, and a payment provider is configured. Otherwise the pricing page says plans are not open yet and offers the demo.
2. **Prices are data with dates**, each carrying the owner decision that approved it. None is in the code or the seed data.
3. **A paid sign-up starts as a demo** and converts when the payment is confirmed (proposal 4 in OD-024). An abandoned payment leaves a working demo, never a half-created account.
4. **The confirmation is applied once.** A repeated confirmation changes nothing.
5. **Card and UPI details never reach our servers**; the owner pays on the gateway's page.

State: the mechanism is built and tested with a test provider that works only in development and CI and is refused in production (WSO-028): a failed payment changes nothing, a confirmed one activates the plan once and restores a read-only account. With no price in force and no provider configured, which is the state of production today, the pricing page, the start page and the plan page all say that paid plans are not open yet. Real paid sign-up is **Blocked** (WSO-029) on two owner decisions: approved prices (OD-007) and the payment partner (OD-009). GST invoices to subscribers, renewals and reminders are planned for M11 (F-ADMIN-011).

## 7. Signing in, roles and the counter

| Who | How they get in | State |
| --- | --- | --- |
| Owner, manager, accountant, staff | Mobile number and a one-time code; the session lasts thirty days on that browser | Built (WSO-020) |
| A person with several shops | Picks the shop in the header; the API checks the membership on every request | Built |
| Cashier at the counter | A PIN of four to six digits on a registered counter; five wrong tries lock it for fifteen minutes | Built (WSO-024) |
| The counter PC itself | A one-time code from the application, valid fifteen minutes, exchanged for a device token; deactivation cuts it off at once | Built (WSO-020) |

Roles: owner, manager, cashier, accountant, staff. Owners manage everyone; managers manage the counter and the books; nobody changes their own access; a shop always keeps one owner. Every change to people, prices, stock and settings is written to an audit log that the application cannot edit.

```mermaid
sequenceDiagram
  actor O as Owner
  participant P as Application
  participant A as API
  participant T as Counter PC
  O->>P: Adds a counter
  P->>A: POST /terminals
  A-->>P: One-time code, valid 15 minutes
  O->>T: Types the code in the billing program
  T->>A: POST /terminals/register (code, device key)
  A-->>T: Device token
  Note over T: Bills are saved on the PC first and work without internet (M07)
  T->>A: When online: bills go up, products and prices come down (M07)
```

## 8. Inside the application today

| Area | Address | What works | State |
| --- | --- | --- | --- |
| Dashboard | `/app` | Days left in the demo, low-stock and negative-stock counts, next steps | Built; sales and kadan figures arrive with billing |
| Billing counters | `/app/terminals` | Add a counter, show its one-time code, deactivate | Built |
| People | `/app/users` | Add by mobile number, roles, suspend, counter PIN | Built |
| Products | `/app/products` | Names in Tamil and English, unit, GST class by date, prices, barcode, search | Built |
| Import | `/app/products/import` | Check a CSV, list errors by row, write all or nothing | Built |
| Stock | `/app/stock` | A permanent history of every change, opening stock, wastage, counts, low stock | Built |
| Plan and payment | `/app/subscription` | The plan, its state and the days left; the plans on offer with their prices; choosing one | Built (WSO-028); real payment waits for WSO-029 |
| Purchases, billing, customers and kadan, GST reports, website, online store | — | — | Planned (M06, M07, M08, M09, M10) |

## 9. The billing counter and sync (planned, M07)

The counter is a full program on the shop's PC with its own database. A bill is complete the moment it is saved locally; sync only copies it to the cloud. Products, prices and tax rates flow down; bills, payments and stock changes flow up, each with a key so that sending twice never creates two. The rules that already exist for it: device registration, cashier PIN, the stock ledger's append-only history, and tax rates by date from the same library the cloud uses. Detail: `Offline-Sync-Architecture.md`, ADR-004.

## 10. Shop websites and domains (planned, M08 and M09)

Each shop gets a website on a platform address at sign-up and can connect its own domain with automatic HTTPS. The site reads the same products and stock as the counter. These sites are served by a separate application on separate hosts, never under `one.webshopify.in`. Detail: `Custom-Domain-Architecture.md`, ADR-005.

## 11. Data and safety

| Promise | How it is kept | State |
| --- | --- | --- |
| One shop never sees another's data | Row-level security in PostgreSQL on every tenant table; a test suite tries to break it on every change | Built |
| History cannot be rewritten | The audit log and the stock ledger accept new rows only | Built |
| Tax rates are never in the code | Rates are rows with dates; the rate on a bill's date is looked up | Built (ADR-010) |
| A bad day is recoverable | Encrypted backups; a restore drill runs on every change and compares every table | Built (WSO-023) |
| Problems can be traced | Every request has an id that appears in logs and in error messages | Built |
| Secrets stay secret | Codes, PINs and tokens are stored only as hashes; payment details never arrive | Built for what exists |

Detail: `Security-Architecture.md`, `Database-Design.md`, `Docs/Operations/Runbooks/Backup-and-Restore.md`.

## 12. Where it runs

```mermaid
flowchart TB
  CF[Cloudflare] --> GW[gateway]
  GW --> WEB[admin-web]
  GW --> API[api]
  GW --> SITES[sites-web]
  API --> PG[(PostgreSQL)]
  API --> VK[(Valkey)]
  API --> S3[(Object storage)]
  WK[worker] --> PG
  WK --> VK
  WK --> S3
```

| Environment | State |
| --- | --- |
| Developer machine | Built: PostgreSQL and Valkey in Docker, the API and the web application run locally |
| Continuous integration | Built: on every change, the checks, the browser suite in both languages and the backup drill run against a fresh database |
| Staging and production | Waiting for the hosting decision (OD-008). Staging answers search engines with "do not index" and names its host in `NG_ALLOWED_HOSTS`. The built web server was checked locally under the production host name: public pages 200, unknown addresses 404, other host names refused |

## 13. Built, blocked, next

| Item | State | Needs |
| --- | --- | --- |
| Platform core, sign-in, people, catalogue, stock | Built | — |
| Entry site, 5-day demo, account states, plan page | Built (WSO-028) | — |
| Paid sign-up with real money | Blocked (WSO-029) | Prices (OD-007), payment partner (OD-009) |
| Public launch of `one.webshopify.in` | Blocked | Hosting and DNS (OD-008), SMS sender registration, legal texts (OD-026), opening date (OD-025), monitoring (OD-021) |
| Customer website addresses | Blocked | The domain for customer websites (OD-011) |
| Purchases, billing counter, websites, store, finance | Planned | M06 to M10 |

## 14. Launch checklist for one.webshopify.in

| # | Item | Owner | State |
| --- | --- | --- | --- |
| 1 | DNS record `one.webshopify.in` on the corporate zone, proxied through Cloudflare | Founder | Waiting (OD-008) |
| 2 | Hosting in an India region; gateway routing as in §3 | Founder | Waiting (OD-008) |
| 3 | SMS sender for sign-in codes, registered for transactional messages | Founder | Not started; development prints the code instead |
| 4 | Privacy notice, terms, refund policy, contact and grievance details in both languages | Founder with legal review | Waiting (OD-026) |
| 5 | Approved plans and prices entered as data | Founder | Waiting (OD-007) |
| 6 | Payment partner and its adapter | Founder, then engineering | Waiting (OD-009) |
| 7 | Bot check on the code request and limits per network address | Engineering | Planned before an open launch |
| 8 | Opening date and audience for sign-up | Founder | Waiting (OD-025) |
| 9 | Error tracking and uptime alerts | Founder, then engineering | Waiting (OD-021) |
| 10 | The feature list on the entry page matches what the release contains | Engineering at each release | Rule in force |
| 11 | A link to the product from `www.webshopify.in` | Founder | After launch date |
| 12 | Host names: the gateway passes `Host` through; staging and health-check names are set in `NG_ALLOWED_HOSTS` (production's is built in) | Engineering | With hosting (OD-008) |
| 13 | The root address chooses the language at the gateway from `Accept-Language`, and addresses with a trailing slash go to the form without one | Engineering | With the gateway |
| 14 | Brand assets for the entry site: favicon and the image shown when a link is shared | Founder | Needed; none is approved for publishing yet (OD-004) |
