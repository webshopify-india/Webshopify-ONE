# ADR-026 — A counter joins its shop with a one-time code and follows the shop's items by transaction number

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-052 · Builds on: ADR-004, ADR-024, `Offline-Sync-Architecture.md`

## Context

Until now the billing counter had made-up goods. It needs the shop's own details, items, prices and tax rates, has to keep them for days without a line, and must never show a cashier one price and charge another. Bills going up to the cloud are the second part and are not in this decision.

## Decision

1. **Joining.** The owner adds a counter in the web application and is shown a code of eight letters, good for 15 minutes and for one use (WSO-020). Typed into the counter (F11), it brings a secret that the counter keeps sealed by Windows for this person on this computer (DPAPI, through Electron's `safeStorage`). A copy of the file is of no use elsewhere. Without such a place to keep it a counter does not join.
2. **A store of its own.** What the counter did before it joined, with made-up goods, stays in another file. Bill numbers of the two cannot mix.
3. **Two questions, for registered counters only.** `POST /counter/hello`: whose bills these are, with all tax rates and their days. `GET /counter/items`: what has changed since a bookmark. No person's sign-in opens them, and no cost price is in them.
4. **The bookmark is a transaction number, not a time.** Each item carries the number of the transaction that last changed what a counter needs, set by the database itself (migration 0016). The bookmark is the oldest transaction still open when the reading began, so a change that began before the reading and ended after it comes with the next one. A time or a running number would lose it. An item may come twice, never not at all. The bookmark names its database; on another one, as after a restored backup, the whole list comes again.
5. **Nothing changes under an open bill.** New prices are taken over only while no bill is being made and three seconds after the last scan. What the buyer was shown is what is charged.
6. **The rate follows the day at the counter.** Items carry their tax class; the counter holds every rate with its days and changes over on the right one without a line. An item whose class has no rate that day is not sold, and the page says how many there are.
7. **No bill without what a bill must say.** Without the branch's address, a GSTIN where one is needed, or the State, the counter names what is missing and saves none.
8. **A removed counter says so and goes on billing.** The cloud's "I do not know you" can also be the cloud's mistake, and a shop must not stand still for it. `Offline-Sync-Architecture.md` §12 asks for a locked screen; that is decided again with the bills' way up. **Changed by ADR-028:** a counter the owner removed is told so in so many words and makes no more bills; any other refusal still stops nothing.
9. **A counter's code has one or two characters** from now on, as bill numbers have room for no more (closes ISS-056).

## What is not there yet

Bills going up (they wait in the counter); the check of the clock against the cloud's; barcodes with a weight or price in them and the QR codes of our own labels; prices by batch; customers and kadan; a new code for a counter whose PC was replaced (ISS-078); renewal of the secret after a year (ISS-079). A shop with a turnover above five crore must show six digits of the HSN code; the counter prints four (ISS-080).

## Alternatives

- **Time of the last change** as the bookmark. Simple, and wrong under two changes at once.
- **A running number for each shop.** Right only if changes of a shop wait for each other, which risks standstills between an import and a purchase.
- **The whole list every time.** Right, and 20 MB for a large shop at every turn.
- **A ready-made sync product** (PowerSync, `Technology-Stack.md`). Another server to run for one table that goes one way.
