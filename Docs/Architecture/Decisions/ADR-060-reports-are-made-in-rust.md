# ADR-060 — Reports are made in Rust

Status: Accepted · Date: 2027-01-02 · Deciders: Founder (OD-036 and the order of 2027-01-02), engineering · Task: WSO-084 · Builds on ADR-038 to ADR-041, ADR-048, ADR-054 and ADR-059

## Decision

1. **The engine makes every report**: the first page, the day book, profit and loss, and the report for GST with the tables of GSTR-1 and GSTR-3B; and the Excel files of the last three. The addresses stay as they were. Writing down an expense stays with the API for now.
2. **The tables of GST moved whole.** Nothing else used them, so they stand in one place, `apps/engine/src/gst.rs`, with their tests. The arithmetic of a bill has not moved: reports add up what documents say and work out no tax.
3. **The API says who may see what.** It can now be asked for several permissions at once, and for those somebody has of a list. Files may also be taken by an account that has run out, as before: the figures are the shop's.
4. **The shop is said in every question to the database, as a fixed value**, besides the fence that keeps shops apart. The fence alone is worked out anew for each row. That was found by measuring: without it the first page took 79 milliseconds instead of 36.
5. **Money is whole paise.** One package is new, `flate2`, which packs the files; the engine for pictures had it already.

## What is different for the user

Nothing.

## What stands twice

The names of the States, which the counter needs as well. A test compares the two lists.

## Measured

The largest shop of the development database, 715 bills with 43,000 lines in a month, on the company's server with other work going on. Middle of 20 times, in milliseconds:

| Report | TypeScript | Rust |
| --- | --- | --- |
| The first page | 33 | 32 |
| The day book of a day | 21 | 24 |
| Profit and loss of a month | 456 | 483 |
| GST of a month | 1,097 | 895 |
| GST as a file | 1,147 | 922 |

Only GST gains, where documents are gone through one by one. In the others the database does the work, and the question to the API is added.

## Next

Stock, purchases, bills and the arithmetic of GST together (ADR-059). That is the part in which a bill could be lost or counted twice, so it is planned on its own before anything is built.
