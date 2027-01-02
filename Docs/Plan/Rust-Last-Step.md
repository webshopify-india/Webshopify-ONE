# Moving stock, purchases and bills to Rust: how, in safe steps

Status: Proposal, nothing of it is built · Date: 2027-01-02 · For: the owner (OD-036) · Follows ADR-059 and ADR-060

## Where we are

In Rust: the websites of shops, pictures, orders, items, reading stock, all reports. In TypeScript: everything that writes stock and bills, customers and kadan, accounts, sign-in, and the counter.

What is left of stock and money in the API is about 4,400 lines. The counter and the shared library for bills are another 5,700 with their tests. This is the part where a fault costs a shop money, so speed is not the aim. Most of the time a bill takes is the database's; no gain in speed is promised here.

## The difficulty, and a way round it

Counts, transfers, purchases and bills all write stock through one function, in the same transaction as their own rows. Moved one after another, that function would stand in two languages for weeks.

**Proposed: put that one function into the database first.** One function in PostgreSQL writes the ledger row, the on-hand and the batch. TypeScript calls it from the first day, and Rust calls the same one later. Then each part can move by itself, and stock is never counted in two ways. With this the order agreed on 2027-01-02, all in one piece at the end, is no longer needed.

## Steps

| Step | What | Shown by | Can be taken back by |
| --- | --- | --- | --- |
| 1 | The one function for stock in the database; TypeScript uses it (a migration) | All tests; the same 40,000 movements through old and new; `check-figures` | The release before |
| 2 | Entries by hand, counts and transfers in Rust | The same writes to two shops alike, as with items | The gateway: one line |
| 3 | Purchases and returns to suppliers in Rust | The same | The same |
| 4 | The arithmetic of a bill as one Rust library, running **beside** the TypeScript: every bill in the tests is worked out by both | Hundreds of thousands of made-up bills, no paisa different | Nothing depends on it yet |
| 5 | The cloud takes bills from counters in Rust | Days without internet replayed, messages sent twice and out of order; no bill lost or doubled | The gateway |
| 6 | The counter and the browser use the Rust library, as WebAssembly | The counter's 54 scenarios; speed on a small PC | The installer before |
| 7 | The TypeScript arithmetic is deleted | | |

Each step is released by itself and stays live for a while before the next.

## What the owner decides

1. Whether to begin with step 1, which changes the order once more.
2. Whether step 6 waits until the counter has been tried on a real Windows PC with a printer. **Recommended**: two unknowns at once are hard to tell apart.

## Before or beside it

These do more for the first shop than this move: the domain for websites (OD-011), a try on a real PC, and the page the law asks for before orders open (ISS-090).
