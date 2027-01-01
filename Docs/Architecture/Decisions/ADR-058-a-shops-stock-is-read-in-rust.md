# ADR-058 — A shop's stock is read in Rust

Status: Accepted · Date: 2027-01-02 · Deciders: Founder (OD-036 and the order agreed with it), engineering · Task: WSO-082 · Builds on ADR-017, ADR-019, ADR-054 and ADR-057

## Decision

1. **Six questions are answered by the engine**: what stands in a branch, what is low, what is below zero, the ledger of an item, its batches, and what is past its date or near it. Entries, counts and transfers, with the lists that belong to them, stay with the API until writing moves.
2. **The addresses stay as they were**, led by method at the gateway, as with items (ADR-057). Neither the screens nor the counters are changed.
3. **The API still says at which branch somebody works** (ADR-019). Its answer about who is asking now also names the branches they may be shown, or refuses the branch they asked for. An answer that says nothing about branches is taken as a fault, never as "all of them". In the same answer the engine gets the shop's own number of days for expiry, so the setting and its default stand once.
4. **Quantities are whole thousandths and money whole paise**, not fractions of a computer. Stock at cost is rounded once per batch, half up.
5. **What an item cost, and what could be worked back from it, leaves only for those who may see it** (OD-034), as before.
6. **The sums of a shop's stock are added up by themselves and joined in the engine.** Joined in one question to the database, a search at a branch of a shop with 5,000 items took 7.6 seconds and was given up. Found by measuring, before it was merged.

## What is different for the user

A search with a backslash in it finds what it names, as with items. Nothing else.

## What stands twice until the arithmetic of bills moves

Which batches a quantity should come from: `plan` in `apps/engine/src/stock.rs` and `planFefo` in `libs/domain/inventory`, by which bills are written. Both have tests, and the comparison of both found no difference. No screen asks the engine for it today. Whether a batch is expired or near its date now stands in Rust only.

## Measured

A made-up shop with 5,000 items, each with a batch, 30 questions of each kind one after the other on the company's server, with other work going on. Middle of the times in milliseconds:

| Question | TypeScript | Rust |
| --- | --- | --- |
| The whole stock | 182 | 118 |
| What is low | 117 | 70 |
| A part of a name, at one branch | 67 | 69 |
| Past its date or near it | 31 | 29 |
| The batches of an item | 10 | 10 |
| The ledger of an item | 10 | 11 |

The long lists gain. The short questions do not: there the database and the question to the API about who is asking are all there is.

## Next

Writing items and stock, then reports, and the arithmetic of bills last (ADR-056).
