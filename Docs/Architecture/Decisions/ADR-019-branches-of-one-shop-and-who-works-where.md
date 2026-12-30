# ADR-019 — Branches: the places of one shop under one GST registration, and who works where

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

WSO-043 lets a shop have more than one branch (F-ADMIN-002, AC-ADMIN-002). The data model had branches from the first day (M05): every stock entry, count, purchase bill and counter names its branch, a plan carries a limit on branches (`ADMIN.branches`), and a person's access may list the branches they work at (`membership.branch_scope`). Three things were missing, and they were found only when transfers between branches (WSO-041) were about to be built:

1. **No way to add a branch.** Every shop had the one branch made at sign-up.
2. **No choice on screen.** Stock, expiry, counts and purchases all worked in "the shop's first branch".
3. **The list of a person's branches was not enforced.** It was checked in one place only, when a cashier unlocks a counter. Through the application's own API a manager limited to one branch could read and change the stock of every branch. With one branch per shop that harmed nobody; with two it is a hole.

Adding a branch also raises questions the first branch never did: where may a branch be, how are its bills numbered apart from the other branches', what happens to a branch that is given up.

## Decision

### 1. A branch is a place of the same business, under the same GST registration, in the same State

A GST registration is for one State; a person with an establishment in another State is, for that establishment, a distinct person (CGST Act s.22(1), s.25(1), (4), (5); RC-078 to RC-080, read from CBIC's consolidated text as on 30.09.2020). The product keeps one GSTIN and one State per organisation. So:

- A branch takes its State and place of supply from the organisation. They are not asked for, and a request that names another State is refused (`OTHER_STATE`).
- A place in another State is **another organisation**: its own GSTIN, its own bills, its own records. One person may belong to several organisations and switch between them in the top bar.
- A place in the same State that has a registration of its own (the law allows one per place of business, s.25(2) proviso) is likewise another organisation. A branch has no GSTIN of its own.

For a shop that is not registered the same rule applies. That is the product's rule, kept so that an organisation has one State; it is not a statement of law.

### 2. The letters that start a branch's bill numbers are unlike any other branch's, and never the beginning of them

A bill number is `<type><branch><counter>/<year>/<sequence>` with nothing between the branch's letters and the counter's (Offline-Sync-Architecture §5; CGST Rule 46(b) asks for numbers unique in a financial year). With one branch any prefix would do. With two, equal prefixes would give two counters the same series, and so would a prefix that begins another: `AB` with counter `C1` and `ABC` with counter `1` both write `ABC1`.

- A prefix is two or three capital letters or digits.
- Within one organisation no two branches have the same prefix, and none begins with another's. Closed branches count: a prefix is never used again, because bills carry it.
- The owner may choose the prefix when adding the branch; left empty, it is taken from the Latin letters of the branch's name (`Anna Nagar` gives `ANN`, then `ANA`, `ANG` …) and numbered (`B02`, `B03` …) when the name has none.
- **It cannot be changed afterwards.** Bills will have been issued under it.
- The database holds all of this itself: a check on the form, a unique index, and a trigger that refuses a prefix that reads like another and makes one shop's branches be written one at a time (migration 0012; baseline SB-40). The application checks first, so that the person gets a plain answer.

A branch's short code is its prefix (the first branch keeps `MAIN`): one thing for the owner to remember.

### 3. The plan's limit counts open branches

`ADMIN.branches` is the number of branches a shop may have **open**. Adding a branch and opening a closed one are refused at the limit (`PLAN_LIMIT`), under a hold per organisation so that two requests at the same moment are counted one after the other. Only the owner may add, close or reopen (`core.branch.manage`, given to no role): it changes what the shop pays for and how its bills are numbered. A manager keeps the name, address and FSSAI number of the branches they work at right (`core.branch.edit`).

An FSSAI number is fourteen digits or nothing (AC-ADMIN-002). An address is optional for now; the bill format will say what a bill needs when the counter is built.

### 4. A branch is closed, never deleted, and only when nothing is left there

Bills, stock, counters and people's access point at a branch, so it is never deleted (the application's database role cannot; baseline SB-04). A branch the shop no longer runs is **closed**:

- It cannot be closed while it is the only open branch, while a stock count is open there, while a transfer is on its way from it or to it (since WSO-041, ADR-020), while a counter there still works (it is deactivated first, so that nobody is cut off by surprise), or while the records show stock there: an item's figure or a batch's figure that is not zero. Stock does not sit at a place that is closed; it is moved or written off first, by entries that say where it went.
- After that nothing new is entered for it by a person: no stock entry, no count, no purchase bill, no cancellation or return of one of its bills, no new counter (`BRANCH_CLOSED`). What it holds stays readable.
- It can be opened again, within the plan's limit.
- An entry at a branch and the closing of that branch wait for each other in the database (the entry holds the branch's row until it is written), so a branch never closes with an entry on its way, and never receives one after it closed.

This is the application's rule for entries made by people, not a wall in the database. Bills made at a counter that was offline when its branch closed must still arrive when they are recovered (Offline-Sync-Architecture: no bill may be lost), so the stock ledger itself does not refuse a closed branch.

### 5. Who works where is enforced in one place, for every route

`BranchAccessService` answers one question for every service that keeps something by branch: where may this caller act?

- An **owner** works everywhere, whatever their list says. For anyone else an empty list means every branch, and a list means those branches.
- A **registered counter** acts at its own branch only.
- A list **without** a branch (stock, low stock, expiry, counts, purchase bills, counters, the shop's branches) shows the caller's branches. **Naming** a branch one does not work at is refused (`403 BRANCH_NOT_ALLOWED`), and so is opening a document of such a branch (a count, a purchase bill).
- An **entry** at a branch also needs the branch to be open (point 4).
- **Nobody hands out more than they hold.** A person limited to branches gives and changes access only for people of those branches, and only to those branches; they cannot give "every branch". The owner gives any access.

What belongs to the shop and not to a branch stays the shop's: the catalogue, suppliers and each supplier's account, the settings, the plan, the list of people.

Row-level security still fences one shop from another in the database. The rule between branches of one shop is in the application: a membership's list is an array, which a database policy cannot use without knowing the person, and the database session carries the shop, not the person.

### 6. One working branch on screen

The application keeps one **working branch** per shop on the device, chosen in the top bar. Stock, Expiry, Stock counts, Purchases, the new purchase bill, the form for a new counter and the dashboard's figures all follow it, and say which branch they are about. A document shows the branch it belongs to. The API is never left to guess: every call names its branch.

A person who works at one open branch sees no choice and no mention of branches: a shop with one branch looks as it did.

## Limits

- **One State and one GSTIN per organisation** (point 1). A business with places in two States runs two organisations and sees no combined figure. Reporting across the branches of one organisation is planned for M20; nothing is planned across organisations.
- **A reorder level belongs to the item, not to the branch.** A branch that does not keep an item shows it as "low" when the item has a reorder level (ISS-054).
- **A supplier's account is the shop's.** Someone limited to one branch who may see purchases sees the whole account with each supplier, amounts of other branches' bills included, though not those bills.
- **The list of people is the shop's.** A manager limited to a branch sees the names of everyone with access, and can change only the people of their own branches.
- **Lowering a plan below the number of open branches** is not handled here: the branches stay open and no further one can be added. What a change of plan does to them is not decided (OD-031).
- **No "all branches" view** on the stock and purchase screens. The API gives one (a list without a branch) to whoever may see every branch; the screens always name the working branch.
- **Moving stock between branches** was two entries by hand when this was written; transfers do it since WSO-041 (ADR-020).
- **A counter's code** may be up to eight characters today, while the bill number has room for two (ISS-056). The series is settled when the counter is built.
- **Section 22 and 25 of the CGST Act were read as they stood on 30 September 2020**; later amendments were not checked (A6).

## Alternatives considered

- **Let a branch be in any State and give it its own GSTIN.** Closer to how a large chain thinks, and what the `state_code` column on a branch seemed to invite. Rejected: two registrations are two distinct persons with separate returns, input tax credit and bill series, and goods moved between them are supplies. That is two sets of books; an organisation is the unit the product keeps books for.
- **Keep prefixes unique and stop there.** Simpler, and wrong for `AB`/`ABC` (point 2). The alternative of a separator between branch and counter would use one of the sixteen characters a bill number may have and change a format that is to be confirmed with the chartered accountant (G08).
- **Enforce the branch list with row-level security.** It would make the rule a database rule like the fence between shops. Rejected for now: it needs the person, not only the shop, in the database session, and a policy on every table kept by branch. One service that every route goes through, proved by a test that fails when any route skips it, is the smaller step; the stronger one stays open (ISS-042 is its neighbour).
- **Delete a branch that has no records.** Tempting for a branch added by mistake. Rejected: "never deleted" is one rule with no exception to test, and closing costs the same click.
- **Close a branch whatever it holds.** Stock would be left at a place nobody works in, a count would stay open for ever, a counter would go on billing for a closed branch.
- **Count closed branches towards the plan's limit.** Then a branch added by mistake would use up a place for ever.
- **Remember the working branch on the server.** A person on two devices may be at two branches. The device is where they stand.

## Consequences

- A shop can open a second branch and work in it from every stock and purchase screen; transfers (WSO-041) have two ends to move stock between.
- The M05 item "branch-scoped access" is now true of the application's API, not only of the counter's PIN.
- Every new route that reads or writes something kept by branch must ask `BranchAccessService`. The API scenario for branches lists the routes that exist and fails when one of them stops asking; a new route has to be added to it.
- Three things are the database's own: a branch is never deleted, a closed branch says when, and prefixes do not read alike.
- For the owner: whether a closed branch should count towards the plan (point 3) and what a smaller plan does to a shop's branches (OD-031), and the two acceptance criteria added with this decision (AC-ADMIN-013, AC-ADMIN-014).
