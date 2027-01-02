# Security baseline

Status: In force since 2026-12-30 (WSO-034) · Owner: Founder · Checked by: CI on every change, the release script on every release, and a person for the last table

This is the list of things that must be true of Webshopify One before a shop's data is trusted to it. It is the "security baseline checklist" of the M05 exit criteria. The design behind it is in `Docs/Architecture/Security-Architecture.md`; this page says what is checked, by what, and where the gaps are.

**How to read it.** Every item has a number (`SB-nn`). Where a machine can prove an item, the same number is printed by the check that proves it, and the check fails the build when the item stops being true. Items only a person can check are in their own table with a name against each. Items that are not true yet are listed at the end, not hidden.

## Run it

| What | Command | When it runs |
| --- | --- | --- |
| The repository | `node scripts/security/baseline.mjs --repo` | CI, every change |
| What the browser downloads | `node scripts/security/baseline.mjs --bundle` (after the web build) | CI, every change |
| The database | `node scripts/security/baseline.mjs --database` (needs `DATABASE_OWNER_URL`) | CI, every change, on a database built from the migrations |
| A running tile: containers and settings file | `node scripts/security/baseline.mjs --tile --env-file <file>` | CI on a tile built from the change; `release.mjs` on every release, production included (it only reads) |
| The gateway's limits | `node scripts/security/baseline.mjs --limits --env-file <file>` | CI. It sends a burst of requests, so it refuses the production tile |
| Pages and headers through the gateway | `node scripts/deploy/smoke.mjs` | CI; every release; any time, also from the internet |
| A real browser | `node scripts/deploy/browser-check.mjs` | CI on a throwaway tile; `--public <address>` reads the live site |
| Known advisories | `pnpm audit --prod --audit-level high`, `pnpm audit --dev --audit-level critical` | CI, every change and every Monday |

The checks that sign in (`smoke.mjs --sign-in`, `browser-check.mjs` without `--public`) write a test person into the tile they are pointed at. They refuse the production tile.

## 1. One shop cannot reach another's data

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-01 | Every table that holds a shop's data enforces row-level security in the database, for the table's owner too. A new table is covered by rule: nobody has to remember to list it | `baseline --database` |
| SB-02 | The tables that belong to no single shop are a short named list, each with its reason (below). The application can only read the plans, prices and roles, and cannot touch the list of migrations | `baseline --database` |
| SB-03 | The application's database role is an ordinary one: it cannot bypass row-level security, create roles or databases, owns no table and can empty none; no table is open to every role | `baseline --database` |
| SB-04 | History cannot be rewritten by the application: it can add to the audit log, the stock ledger, the purchase documents and the counters' bills and never change or delete them; on a purchase bill it can write the cancellation and nothing else (ADR-015). A supplier, a batch, a batch's stock figure and a branch can be changed and never deleted. A stock count is written while it is open and cannot be changed once it is posted or cancelled, nor can its lines; a count is never deleted (ADR-018). A transfer between branches is written when it is sent and closed once, as received or taken back; after that it cannot be changed, a line always keeps what was sent, and neither is ever deleted (ADR-020). A shop's barcode scheme, with the run of numbers it has given its items, is changed and never deleted (ADR-021) | `baseline --database` |
| SB-05 | No request reads or writes another shop's rows through the API | The isolation suite (`libs/domain/core/src/lib/db/rls.spec.ts`) and the "another shop" steps of the API suite, in CI's test step |
| SB-06 | A role can do what its permissions say and no more; an owner-only action is refused to a manager | `apps/api/src/app/auth/permissions.spec.ts` and the API suite, in CI's test step |
| SB-39 | A row that names a batch names its own shop and item with it: the database refuses a batch of another item, or of another shop's item, whatever the application does. A foreign key is checked without row-level security, so the reference has to carry the shop itself (migration 0010, ADR-017) | `baseline --database`, and the "another shop" steps of the batch test in the API suite |
| SB-40 | Two branches of a shop cannot have bill prefixes that read alike. A bill number is type, branch and counter with nothing between them, so a prefix is unique in the shop, two or three capitals or digits, and never the beginning of another branch's; the database refuses anything else, whoever writes it (migration 0012, ADR-019) | `baseline --database` (the index, the check and the trigger are in place and on, and no such pair is in the data), and the "written around the application" steps of the branches test in the API suite |
| SB-41 | Inside a shop, a person whose access lists branches reads and changes the stock, counts, purchase bills and counters of those branches only; a registered counter acts at its own branch; nobody gives or changes access wider than their own; a closed branch takes no new entry (ADR-019). This fence is the application's, not the database's | The branches scenario of the API suite, in CI's test step: it goes through every route kept by branch as a person limited to one branch, and as a counter. The transfers scenario does the same for a transfer's two ends: who may send, receive, take back and read (ADR-020). Each of 39 rules was taken out once and the scenario failed every time, one of them only after a step was added for it (TEST_LOG, WSO-043) |
| SB-42 | A shop's own barcodes stay inside the numbers kept for that: its item numbers start with 04, 02 or 20 to 29, its weight and price barcodes with 02 or 20 to 29 and not with the item prefix, in one of four layouts, and nothing is ever numbered under a prefix GS1 has licensed to someone (India's 890 among them); a scale code belongs to one item in the shop. The database refuses anything else, whoever writes it (migration 0014, ADR-021) | `baseline --database` (four checks and an index, in place and valid; no scheme in the data outside them), and the last part of the barcodes scenario of the API suite |

Tables that belong to no single shop (SB-02):

| Table | Why it is not fenced by shop |
| --- | --- |
| `core.user` | A person, who may work in several shops. See the open items |
| `core.session` | A signed-in person, found by a secret before any shop is selected |
| `core.otp_challenge` | A sign-in code, asked for before the person is known |
| `core.plan`, `core.plan_entitlement`, `core.plan_price`, `core.role_permission` | The same for every shop; read-only to the application |
| `public.schema_migrations` | The list of applied migrations; the application has no access |

A counter's registration code and its device session are also found by a secret before any shop is known. Since migration 0009 they are fenced all the same: with no shop selected the application reads them as before, and once a shop is selected only that shop's rows exist.

## 2. Signing in

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-07 | A sign-in code works once, stops working after its time (ten minutes) and after five wrong attempts, and a number gets five codes an hour. Guesses or requests that arrive at the same moment are counted one by one, so a burst cannot outrun either limit | API suite ("counts every wrong sign-in code and stops at five…"), CI's test step |
| SB-08 | The session cookie belongs to this host only: `__Host-` name, `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain` | `smoke.mjs --sign-in` and `browser-check.mjs`, CI's tile job |
| SB-09 | In production a code is never part of an answer to the browser; the development sender is refused | `smoke.mjs --sign-in`; `apps/api/src/app/auth/otp-sender.spec.ts` |
| SB-10 | Signing out ends the session on the server | `smoke.mjs --sign-in` |

## 3. What the browser is told

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-11 | The content policy allows scripts and styles from this site's own files, and the few written into a page only with that request's nonce. No `'unsafe-inline'`, no `'unsafe-eval'`. Every request gets a nonce of its own (ADR-016) | `smoke.mjs` on seven kinds of page; `baseline --repo` and `--bundle`; `browser-check.mjs` |
| SB-12 | Pages carry HSTS, `nosniff`, no framing, a referrer policy, a permissions policy and an opener policy | `smoke.mjs` |
| SB-13 | The server software is not named | `smoke.mjs` |
| SB-14 | Answers of the API are never stored; pages are checked with the server on every visit | `smoke.mjs` |
| SB-15 | Search engines are told not to list the site until launch, and never the application | `smoke.mjs` |
| SB-16 | No request leaves the site: fonts, scripts and pictures are its own | `browser-check.mjs` |
| SB-17 | The browser test suite runs under the same policy: the development server sends the gateway's own, and a scenario fails if the browser had to block anything | `baseline --repo`; every scenario of `apps/admin-web-e2e` |
| SB-18 | No screen needs what the policy forbids: no style attribute, no event handler in markup, no bypass of the sanitiser, no code built from a string | `baseline --repo` |

## 4. The gateway

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-19 | Only the public host name is answered; any other gets no answer at all | `smoke.mjs` |
| SB-20 | Requests for sign-in codes are limited per visitor address: a burst of ten, then twenty a minute, the rest told to wait | `baseline --limits` |
| SB-21 | A request body over 2 MB is refused before it reaches the API | `baseline --limits` |

## 5. The tile

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-22 | Only the gateway publishes a port, and only on the server's own address; the tunnel is the one way in | `baseline --tile` |
| SB-23 | PostgreSQL has no port on the server and sits on a network with no way out; only the gateway is also on the tunnel's network | `baseline --tile` |
| SB-24 | Each program runs with no more than it needs. API and web: an unprivileged user, a read-only file system, every capability dropped. Gateway: a read-only file system and the four capabilities NGINX needs to listen and to hand requests to its unprivileged workers. Backup: a read-only file system and one capability. Nothing is privileged or holds the Docker socket | `baseline --tile` |
| SB-25 | The API signs in to the database as the application role and holds neither the owner's password nor the backup passphrase; the web server is given no secret at all | `baseline --tile` |
| SB-26 | The API runs with its production switches: no development sign-in codes, no test payments, no development headers | `baseline --tile` |

## 6. Secrets

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-27 | No settings file with real values is in Git; only the examples are | `baseline --repo` |
| SB-28 | Nothing in Git has the shape of a secret: keys, tokens, or a secret setting given a real-looking value | `baseline --repo` |
| SB-29 | The tile's settings file can be read by its owner only | `baseline --tile` |
| SB-30 | Nothing the browser downloads names a server setting or holds a secret; no source map is served | `baseline --bundle` |
| SB-31 | Logs carry no codes, tokens or cookies | API suite ("never logs credentials"), CI's test step |

SB-28 looks for known shapes. It is a net, not a proof: a secret of an unknown shape would pass. The review of each change is still the first defence.

## 7. Packages

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-32 | An install is the locked one: CI installs with a frozen lock file | CI's install step |
| SB-33 | No known advisory rated high or critical against a package that runs in production | `pnpm audit --prod --audit-level high` in CI |
| SB-34 | No known critical advisory against the build and test tools | `pnpm audit --dev --audit-level critical` in CI |
| SB-35 | The API image holds the API's own packages and nothing from the build tools | The image build stops if a package the bundle needs is missing (`infra/docker/check-bundle-modules.cjs`); the tile job starts the image |
| SB-43 | No known advisory against a Rust package of the picture program | `node scripts/security/crates.mjs` in CI: every package of `Cargo.lock` is asked for at osv.dev |
| SB-44 | A picture from a person is read only in a process of its own, without the API's settings, for ten seconds at most, and only files made anew are kept | `apps/pictures` with its tests (damaged files, enormous claims, notes of a camera); the engine's tests; `smoke --sign-in` in the tile |
| SB-45 | What a visitor reported about a shop cannot be read by the application, and only the platform's people can close a website or open it again | The rights of migration 0033; the engine's tests try each forbidden thing as the application's role; `smoke --sign-in` closes a site in the tile |
| SB-46 | The engine lets nobody change anything whom the API would not: it asks for each request, passes on credentials only, and hands a refusal through | The engine's tests against a stand-in of the API; "tells another program of the tile" in the API suite; `smoke --sign-in` in the tile |
| SB-47 | Under a shop's host nothing of the application answers: neither its API nor its health, signed in or not | The engine's tests ask for each under a shop's host; `smoke` asks the tile |
| SB-48 | The engine shows a shop's items to its own members and counters only, and what an item cost only to those the API names (OD-034) | The engine's tests (another shop's item is not there; a cost is null for who may not see it); the API suite asks every address of the engine's catalogue as each role and as a counter; `smoke` asks the tile |
| SB-49 | The engine shows stock only of the branches the API names for the caller, and an answer without them counts as a fault (ADR-019, ADR-058) | The engine's tests (somebody who works nowhere sees nothing; a branch that is refused stays refused; stock at cost is null for who may not see it); the API suite asks as people of one branch and as a counter; `smoke` asks the tile |
| SB-50 | The engine writes a shop's items only for those the API lets, never for a shop that has run out, and never another shop's; of a file all is written or nothing (ADR-059) | The engine's tests (nobody, a read-only shop, another shop's item, a file with one wrong row); the API suite writes its items through the engine; `smoke` writes one in the tile |
| SB-51 | The engine tells reports only to those the API lets, each part of the first page by its own permission, and only of the branches somebody works at; who takes a file is written down (ADR-060) | The engine's tests (nobody, another shop, somebody who works nowhere, a part without its permission); the API suite asks as each role; `smoke` asks the tile |
| SB-52 | A complaint is read by the shop it was made to and by whoever has its secret address, which no log and no table has; who made it is deleted 180 days after the answer (ADR-061) | The engine's tests (another shop, a guessed address, the log, 179 and 181 days); row-level security as for every table of a shop; `smoke` sends one in the tile |
| SB-53 | Stock is written only at a place and for an item of the shop it is written for, whichever program writes it (ADR-062) | The engine's tests call the functions as the application's role with a place, a branch and an item of another shop, and with no shop: refused |

## 8. Backups

| Item | What must be true | Proved by |
| --- | --- | --- |
| SB-36 | A backup is encrypted (AES-256) and comes with a checksum | `scripts/db/backup.mjs` in CI and in the tile |
| SB-37 | A backup restores into an empty database with every table equal to the original, by rule and not by list | `scripts/db/restore-drill.mjs` in both CI jobs; weekly inside the tile |
| SB-38 | The tile says so when a backup is late or a restore failed | `backup-loop.mjs --check`, the backup service's health |

## 9. Checked by a person

No machine here can check these. Each needs a name and a date.

| Item | What must be true | Who | State on 2026-12-30 |
| --- | --- | --- | --- |
| SB-P1 | A copy of the tile's settings file, with the backup passphrase, is kept in the password manager | Founder | `[TBD: confirm]` |
| SB-P2 | Backups are copied off the server | Founder | Not arranged (OD-028, WSO-033) |
| SB-P3 | Cloudflare: HTTPS only, the tunnel's routes as documented, nobody else can change them | Founder | `[TBD: confirm]` |
| SB-P4 | The server: who can log in, operating-system updates, the disk the data is on | Founder | `[TBD: confirm]` |
| SB-P5 | GitHub: who can push, and whether the repository stays public (OD-020) | Founder | Public by OD-003; OD-020 pending |
| SB-P6 | Somebody is told within minutes when the site is down or the API fails | Founder | Not arranged (OD-021, WSO-037) |
| SB-P7 | Sign-in codes reach people by SMS, not through the operator | Founder | Not arranged (OD-029, WSO-032, ADR-014) |

## 10. Not true yet

Known gaps, each with where it is tracked. None of them is hidden by a passing check.

| Gap | Why it matters | Tracked in |
| --- | --- | --- |
| The backup service runs as root inside its container (with one capability and a read-only file system) | Less than the other services have, but more than it should need | ISS-041: hand the backup folder to an unprivileged user on the server, then run the service as that user |
| A person's record (`core.user`: name and mobile number) is not fenced by shop | A mistake in a handler could read people of other shops | ISS-042 |
| Build and test tools have known advisories below critical | They run on developers' machines and in CI, not in the product | ISS-043; listed by `pnpm audit --dev` every Monday |
| The browser does not report a blocked script to us | A broken or attacked page is seen only when someone looks | With error tracking (WSO-037, OD-021) |
| Images are not scanned, and no list of their packages is published | `Security-Architecture.md` §7 asks for both | ISS-044 |
| PostgreSQL's container has a writable file system | The stock image; its data is on a volume | ISS-044 |
| References between a shop's tables other than to a batch (an item, a supplier, a bill) do not carry the shop: the database would accept a row that points at another shop's row if the application ever wrote one | The application looks every such row up inside the shop first, and row-level security hides the other shop's row from any query, so nothing can be read through it. It is a second fence that is missing, not an open door | ISS-048 |
| The fence between the branches of one shop is in the application only (SB-41): a new route that forgot to ask where the caller works would not be stopped by the database | Row-level security stops one shop reaching another, not one branch reaching another: the database session carries the shop, not the person | ISS-057; the scenario lists the routes that exist, and a new route has to be added to it |
| Trusted Types are not required by the policy | A second fence against markup built from strings; SB-18 covers the same ground by reading the source | ADR-016, Limits |

## History

| Date | Change |
| --- | --- |
| 2026-12-30 | First version (WSO-034). With it: the content policy without `'unsafe-inline'` (ADR-016), row-level security on the two device tables (migration 0009), a hardened gateway container, the unused build package removed from the runtime list and the development server updated past a critical advisory. Writing down what proves SB-07 showed that the limit on sign-in attempts had never applied; it does now (ISS-045) |
| 2026-12-30 | Released to the live site as version `2026.12.30-004d3d9`. The gap "the live site has not run under the new content policy yet" is closed: Cloudflare's own script carries the page's nonce and a real browser blocks nothing (ISS-047, TEST_LOG) |
| 2026-12-30 | SB-39 added with stock by batch (WSO-039): a reference to a batch carries the shop and the item. SB-04 now also covers a batch's stock figure. New known gap: the same is not yet true of other references between a shop's tables (ISS-048) |
| 2026-12-30 | SB-04 extended to stock counts (WSO-040): a posted or cancelled count is final, by two triggers that the check finds in place and switched on |
| 2026-12-30 | SB-40 and SB-41 added with branches (WSO-043): bill prefixes that cannot read alike, held by the database; and who works at which branch, held by the application and proved by a scenario through every route. SB-04 now also covers a branch, which is never deleted. New known gap: the fence between branches is not the database's (ISS-057) |
| 2026-12-30 | SB-40 and SB-41 are on the live site: branches released as version `2026.12.30-3a63c4c`. The database's rules for bill prefixes were read in place there; the access rule was not tried there, because it needs a sign-in (TEST_LOG) |
| 2026-12-30 | SB-04 extended to transfers between branches (WSO-041): a received or cancelled transfer is final, by two triggers that the check finds in place and switched on, and it is never deleted. SB-41 now also rests on the transfers scenario. New: `scripts/db/check-figures.mjs` compares every stored stock figure and every transfer with the ledger in CI (part of ISS-050) |
| 2026-12-30 | SB-42 added with the shop's own barcodes (WSO-042): the prefixes and layouts of a shop's barcode scheme are held by the database, and a scale code is one item's. SB-04 now also covers the scheme, which is never deleted. With the checks and the index taken away on a scratch database, the baseline and the API scenario both fail |
| 2026-12-30 | SB-42, and SB-04 for transfers and the barcode scheme, are on the live site: released as version `2026.12.30-1ebc0a6`. The tables' fences, the two transfer triggers, the scheme's checks and the scale-code index were read in place there. The access rules of transfers were not tried there: the site has no shop yet |
| 2026-12-31 | SB-04 extended to the counters' bills (WSO-052): bills, their lines and payments and the answers to counters can be added and never changed or deleted by the application |
| 2026-12-31 | A counter's second copy of unsent bills (ADR-028): sealed for the cloud, signed by the counter, brought in by the owner or a manager of the branch only. Its key follows from `AUTH_SECRET`: changing that secret makes older copies unreadable |
