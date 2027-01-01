# ADR-056 — The websites of shops move to Rust

Status: Accepted · Date: 2027-01-01 · Deciders: Founder (OD-036: Rust is used fully; the order of moving agreed on 2027-01-01), engineering · Task: WSO-080 · Builds on ADR-049 to ADR-055

## Decision

1. **Everything about a shop's website is answered by the engine**: its pages and pictures, what the owner writes, chooses, looks at and publishes, and which goods stay off. The TypeScript for it is deleted, not kept beside.
2. **Moved, not changed.** Before it was deleted, both were asked the same and every answer compared: made-up shops with awkward texts, in six different runs of 676 answers each, pages byte for byte, the history in the database too. No difference remained. In the first run the only two were in the comparing itself.
3. **Under a shop's host the gateway leads everything to the engine.** So the engine keeps the fence the gateway's list of addresses was: there it answers neither the application's API nor its health, whoever asks.
4. **Asked of the API**: who somebody is and what they may do (`/may`), and what quantities at prices come to (`/sums`), by the one arithmetic of bills.
5. **The picture program is in one image again**, the engine's. The API reads no picture any more.

## What it brought

A page with 500 items in 15 ms instead of 33 in the middle of 120, in a comparison on the company's server with other work going on. The engine held 10 MB after it, the API 176 MB.

## Rules that stand twice until the API has moved as well

- Until when an account may write (`accountAccess` in the contracts), read from its dates.
- The numbers and names in `libs/shared/contracts/src/lib/site.ts`, which the screens need.

## Next in the order

Items and stock, then reports, then the arithmetic of bills and GST last: written once in Rust and used by the counter, the browser and the cloud alike. The screens stay in Angular.
