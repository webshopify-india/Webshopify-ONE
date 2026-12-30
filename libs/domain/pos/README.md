# pos

The billing counter's own store: what a bill comes to, how it is saved on the
counter's disk with its number, and how it reaches the cloud once
(ADR-004, `Docs/Architecture/Offline-Sync-Architecture.md`).

- `src/lib/bill.ts`: a bill worked out in whole paise from tax-inclusive
  prices, its number, and what stops it (no payment, a price above the MRP).
- `src/lib/store.ts`: SQLite on the counter. A bill, its lines, its payments,
  its number and the message to the cloud are one commit: all of it or none.
- `src/lib/sync.ts`: sends what is waiting, and the receiving side as a
  reference: the same message twice makes one bill.
- `src/lib/ulid.ts`: ids made at the counter, in the order of time.

`node --no-warnings --import tsx libs/domain/pos/src/testing/bench.ts` measures it and kills it in the middle of
saving. Written for the M01 benchmark (WSO-006) with the SQLite that Node
brings itself; nothing outside `store.ts` knows which SQLite it is.
