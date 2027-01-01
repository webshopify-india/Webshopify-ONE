# ADR-057 — A shop's items are read in Rust

Status: Accepted · Date: 2027-01-01 · Deciders: Founder (OD-036 and the order agreed with it), engineering · Task: WSO-081 · Builds on ADR-052 to ADR-056

## Decision

1. **Reading first, writing later.** Units, tax classes, groups and items are read from the engine. Adding, changing and importing them, the shop's own barcodes, and what a scanned code stands for stay with the API until their own turn.
2. **The addresses stay as they were.** The gateway leads by method as well: reading goes to the engine, changing to the API. Neither the screens nor the counters are changed. The development server does the same (`apps/admin-web/proxy.conf.mjs`).
3. **The API still says who somebody is** (ADR-054). New is a question without a permission, for what every member and every counter may read, and `also`: whether they may see something the answer depends on. Here that is what an item cost (OD-034). The engine leaves the cost out in the database's own answer, so it is never there to be forgotten.
4. **What a code of the shop's own means stays in one place**, the catalogue library, which the counter uses too. When somebody searches with 13 digits or a label's code, the engine asks the API what it names.
5. **Items are picked first and told of afterwards.** The first form went through every barcode of the shop for each item shown. That was found by measuring and is gone.

## What is different for the user

One thing: a search with a backslash in it now finds what it names. Before it found nothing.

## What stands twice until writing has moved as well

How an item is put into words (`ProductView`): the API answers with it after a change and after a scan. The comparison of both found no difference, and the API's suite reads every change back through the engine.

## Measured

A made-up shop with 5,000 items, each with a barcode, 100 questions of each kind one after the other on the company's server, with other work going on. Middle of the times in milliseconds:

| Question | TypeScript | Rust |
| --- | --- | --- |
| The list as it opens, 50 items | 47 | 18 |
| 200 items | 56 | 35 |
| A part of a name that fits many | 39 | 30 |
| A whole barcode | 30 | 18 |

Most of what remains is the database's own work, and a question to the API each time about who is asking.

## Next

Stock, read in the same way. Then writing both, then reports, and the arithmetic of bills last (ADR-056).
