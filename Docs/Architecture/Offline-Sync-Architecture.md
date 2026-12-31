# Offline Sync Architecture

Status: Draft v0 for G07 review · Owner: Founder (technical lead) · Last updated: 2026-12-29 · Decision: ADR-004

## 1. The requirement

A shop must bill, print and record payments and kadan with no internet for at least seven days, then reconnect and end up with exactly the same bills in the cloud: none lost, none duplicated, every number unique and consecutive within its series as GST rules require. This is the product's most important technical promise.

## 2. Principles

1. **The terminal is the system of record for what it created.** A bill committed locally is final; the cloud receives it, it never "approves" it.
2. **Documents are immutable.** A bill is never edited after commit. Corrections are new documents (void with reason, credit note, exchange) that reference the original.
3. **Reference data flows down; documents flow up.** Catalogue, prices, taxes, customers and settings are authored in the cloud (or in the admin app) and replicated to terminals. Bills, payments, shifts, stock movements and kadan entries authored at the terminal are pushed up.
4. **Every operation is idempotent.** Each pushed event carries a globally unique key; applying it twice has no effect.
5. **Conflicts are designed out, not resolved by heuristics.** Append-only documents and server-owned reference data mean the only conflicts are advisory (price changed while offline, stock went negative), handled by rules below.

## 3. Terminal data model

Local SQLite database (WAL mode, `synchronous=FULL` for document commits).

| Group | Tables (local) | Source |
| --- | --- | --- |
| Reference (replicated) | products, variants, barcodes, units, categories, price_lists, tax_rates, hsn, customers, suppliers, settings, quick_keys, users_pins | Cloud change feed |
| Documents (authored) | bills, bill_lines, bill_payments, holds, shifts, cash_movements, stock_movements, kadan_entries, returns | Terminal |
| Sync | outbox (ordered events), inbox_cursor, applied_server_seq, sync_log, attention_queue | Terminal |
| Local | print_jobs, device_bindings, health | Terminal |

Capacity target: 100,000 products with barcodes and Tamil and English names; search through SQLite FTS5; database size in the low hundreds of megabytes at most.

## 4. Identifiers

- Every entity, local or cloud, is keyed by a **ULID** (26 characters, time-ordered, generated where the entity is created). The cloud stores the terminal's ULID as the primary key; there is no "server id" to map.
- Every outbox event has an **idempotency key** `= <entity ULID>:<event type>:<version>`.
- Every terminal has a **terminal code** (per branch, assigned by the cloud on registration) and a **device key pair** for authentication.

## 5. Invoice numbering under CGST Rule 46

Rule 46(b) (CBIC text, verified 2026-12-29) requires "a consecutive serial number not exceeding sixteen characters, in one or multiple series, containing alphabets or numerals or special characters — hyphen or dash and slash … unique for a financial year". Separators count towards the sixteen. The design uses one series per terminal and document type:

```
<Type><Branch><Counter>/<YY>/<Sequence>
e.g.  IVNR2/28/000417     (15 characters; maximum 16)
```

- `Type` is one letter: `I` tax invoice, `B` bill of supply, `M` invoice-cum-bill of supply (Rule 46A, mixed taxable and exempt supplies to unregistered customers), `C` credit note, `D` debit note, `S` cash memo for unregistered businesses, `K` consolidated daily invoice (optional, sub-₹200 B2C).
- A transfer between branches is not a bill and has a series of its own, by branch and financial year, under the letter `T` with no counter in it: `TMUR/27/000001` (ADR-020). It is written in the cloud, not at a counter.
- `Branch` is 2 to 3 characters and `Counter` 1 to 2 characters, both assigned by the cloud, so two terminals can never share a series. Because nothing separates the two, the branch's characters are unique in the organisation **and never the beginning of another branch's** (`AB` with counter `C1` and `ABC` with counter `1` would both read `ABC1`); the database refuses anything else since WSO-043 (ADR-019, migration 0012). A counter's code has one or two characters since WSO-052. `YY` is the last two digits of the financial year's ending year (2027-28 → `28`); `Sequence` is six digits (999,999 bills per terminal per year).
- The terminal allocates the sequence locally and monotonically within a financial year, in the same SQLite transaction as the bill. There is no gap when offline and no dependence on the cloud at billing time.
- The format letters and the year convention are confirmed with the chartered accountant at G08 (`Docs/Research/Compliance-Requirements.md` §8).
- The cloud enforces uniqueness of `(org_id, series, financial_year, sequence)` and rejects a duplicate as a hard error that raises an alert, since it indicates a cloned terminal database.
- Financial year rollover (1 April) is decided by the bill date; see clock rules below.

## 6. Event flow

```mermaid
sequenceDiagram
  participant C as Cashier
  participant P as POS (SQLite)
  participant S as Sync agent
  participant A as Cloud API (sync module)
  participant M as Domain modules
  C->>P: Scan items, take payment
  P->>P: BEGIN; insert bill, lines, payments; allocate number; insert outbox events; COMMIT
  P->>C: Print receipt
  S->>A: POST /sync/push {terminal, events[1..500]} (when online)
  A->>A: For each event: if key in inbox → duplicate; else apply in transaction + record key
  A->>M: Emit BillCreated etc. via outbox
  A-->>S: results[] {key, status: applied|duplicate|rejected, server_seq}
  S->>P: Mark events acked; move rejected to attention_queue
  S->>A: GET /sync/pull?cursor=<applied_server_seq>
  A-->>S: changes[] (reference data since cursor) + new cursor
  S->>P: Apply changes; advance cursor
```

### Push

- Events are pushed strictly in local creation order per terminal in batches of up to 500, compressed.
- The cloud applies each event in its own transaction and records the idempotency key in `sync.inbox` (unique index). A replay returns `duplicate` with the original result.
- Results are per event. `rejected` carries a machine-readable reason. Events that causally depend on a rejected event (same bill) are held; independent later events continue. Rejections are rare by design (schema violations, forbidden series) and appear in the terminal's attention queue and the admin app.

Built since 2026-12-31 (WSO-052, ADR-027) as `POST /counter/messages`, at most 100 at a time and in practice 20; the inbox is `sales.counter_message`. Nothing depends on a refused message yet, since bills are the only kind.

### Pull

- The cloud keeps a per-organisation `change_log` with a monotonically increasing `seq`. Terminals pull changes after their cursor, filtered to their branch where relevant (prices, stock snapshots), and apply them in order. Large initial loads use a snapshot endpoint, then the log.
- Reference data deletions are soft (`deleted_at`) so a bill referencing a product deleted while offline still resolves.

Built since 2026-12-31 for items, prices and rates (WSO-052, ADR-026): instead of a change log each item carries the number of the transaction that last changed it, and one endpoint serves both the whole list and what changed. Changes wait until no bill is open at the counter.

### Schedule

- Push and pull run every 30 seconds while online and immediately after a bill is committed; exponential backoff on failures; a manual "sync now" button; a visible indicator of pending events and last successful sync.

## 7. Clock rules

Built since 2026-12-31 (WSO-052, ADR-029), and without a line as well: a PC whose date is before its own last bill makes none. Until the counter has PINs, whoever stands there confirms.

- The terminal compares its clock with the server at every sync. Skew under 5 minutes is corrected silently in display only (bill timestamps keep local time; the cloud records `received_at`). Skew between 5 minutes and 24 hours shows a warning to the manager. Skew above 24 hours blocks new bills until a manager confirms the date, because the financial year and GST period depend on it.
- Each bill stores `bill_date`, `local_created_at`, `terminal_tz_offset` and, after sync, `server_received_at`.

## 8. Stock while offline

- The terminal keeps a projected stock per product: the last snapshot received from the cloud minus local unsynced movements. Single-counter shops in R1 therefore see accurate stock.
- Selling below zero is allowed with a warning by default (a shop will not refuse a sale because the system is wrong); the organisation can switch to blocking.
- The cloud is authoritative for stock after applying events; the admin app shows negative stock as an exception to fix.
- Online store availability uses the cloud's view with safety stock per product and reservations for unpaid orders; when a terminal has been offline for more than a configurable period, online availability for that branch is reduced by its typical offline sales rate or set to "confirm by phone" (configurable).
- Multi-counter LAN coordination (R1.1) adds a per-terminal soft allocation of stock and a local hub; it does not change the event model.

## 9. Payments while offline

| Mode | Offline behaviour |
| --- | --- |
| Cash | Fully supported |
| Kadan (credit) | Fully supported; local credit limit check against last known balance, warning only |
| Card via external terminal | Recorded as card payment with reference; reconciled later |
| UPI dynamic QR (gateway) | Needs internet; when offline the POS falls back to the shop's static UPI QR |
| UPI static QR | Payment marked `unverified`; the cashier confirms on the customer's phone; the bill carries the flag; reconciliation in the admin app marks it verified from bank statement or gateway data |

Payment verification never changes the bill; it changes the payment record's status.

## 10. Durability and recovery

- Bill, lines, payments, number allocation and outbox events are written in one SQLite transaction with `synchronous=FULL`; a power cut leaves either a complete bill or none.
- An incomplete bill in progress (not yet committed) is held in a draft table and offered for recovery on restart.
- Built since 2026-12-31 (WSO-052, ADR-028) in place of the next two points: unsent bills are written a second time, sealed for the cloud and signed, to a USB stick or folder the shop chooses, and a replaced PC is a new counter with a series of its own.
- The local database is copied nightly to a second location on the PC (and optionally a USB drive); the copy is encrypted.
- Terminal replacement: install, register with a new one-time code, restore reference data from the cloud; unsynced bills are recovered from the encrypted local backup if the old disk is readable; otherwise the manager re-enters them from printed receipts with a special "recovered" flag.
- Cloned databases (the same terminal database copied to two PCs) are detected by duplicate series and blocked.

## 11. Failure scenarios and specified outcomes

| # | Scenario | Outcome |
| --- | --- | --- |
| F1 | Power cut during bill save | Either the whole bill is committed and printed, or nothing is; no number is consumed without a bill |
| F2 | Same batch pushed twice (network timeout after server applied) | Every event returns `duplicate`; no second bill |
| F3 | Events arrive out of order (retry of an earlier batch after a later one) | Per-event idempotency makes order irrelevant for independent events; dependent events are held and retried |
| F4 | Price changed in cloud while terminal offline | Bill keeps the price used at the counter; a price-variance report lists the difference; no bill is altered |
| F5 | Product deleted in cloud while offline | Soft delete; bill resolves the product; product shows as inactive afterwards |
| F6 | Customer exceeds kadan limit offline | Warning with override by manager PIN; event carries the override |
| F7 | Terminal clock wrong by a day | New bills blocked until a manager confirms the date; synced bills carry both timestamps |
| F8 | Financial year rolls over while offline | Sequence restarts for bills dated 1 April or later based on bill date; both series sync correctly |
| F9 | Two terminals with the same series (cloned database) | Server rejects the second, alerts the owner, blocks the cloned terminal |
| F10 | Cloud unavailable for days | POS unaffected; outbox grows; sync resumes; batches stream in order |
| F11 | One event in a batch rejected | Only dependent events held; the rest apply; attention queue shows the rejection with a fix path |
| F12 | Terminal disk failure | Synced bills are in the cloud; unsynced bills recovered from encrypted local backup or re-entered as recovered |
| F13 | Bill voided after sync | A void document references the bill; the original remains; stock and ledgers reverse through the void event |
| F14 | Online order sells last unit while counter sells it offline | Both sales exist; stock goes negative; exception shown; store availability rules reduce recurrence |

Each scenario has a test in the sync test suite; G07 requires every row to have a passing test or a documented reason.

## 12. Security

- Device key pair created on registration; requests signed; keys stored in the OS credential store.
- Local database encrypted at rest (cipher decided in M03 after M01 measurements); PIN-protected UI.
- Remote deactivation stops sync and locks the UI but preserves unsynced data for recovery.

## 13. Observability

- Every sync batch logs size, duration, result counts and cursor; the cloud alerts when a terminal has not synced for a configurable period, when rejections appear, or when duplicate series are detected.
- The admin app shows per-terminal last sync time, pending events and attention items.

## 14. Testing strategy

- Deterministic simulation harness that replays scripted days of billing against a fake clock and a fault injector (timeouts, partial batches, process kills).
- Property-based tests: for any interleaving of push, retry and crash, the cloud contains exactly the committed bills.
- Hardware tests: real power cut on the reference PC during save (B9 in the benchmark plan).
- Load: 5,000 queued events sync without duplicates (B10).
