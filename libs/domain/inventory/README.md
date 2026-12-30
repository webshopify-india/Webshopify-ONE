# inventory

Where stock sits, every change to it, what is on hand, its batches with their
expiry dates, stock counts, and transfers between branches (Database-Design
§inventory; WSO-026, WSO-038, WSO-039, WSO-040, WSO-041; ADR-017, ADR-018,
ADR-020).

- `src/lib/db/schema.ts`: the tables of PostgreSQL schema `inventory`, all with
  row-level security. `stock_movement` is the ledger: the application can add a
  row and cannot change or delete one. `stock_snapshot` is an item's on-hand,
  the figure every decision is taken on. `batch` is a lot of one item as it
  arrived; `batch_stock` is what the ledger says of each batch; `stock_count`
  and `stock_count_line` are a count and what was written down on it;
  `transfer` and `transfer_line` are stock sent from one branch to another
  (migrations 0006, 0008, 0010, 0011, 0013).
- `src/lib/adjustment.ts`: entries by hand as pure functions: how opening stock,
  an adjustment, wastage and a count turn a typed quantity into a ledger row,
  and how a quantity is written for its unit.
- `src/lib/batches.ts`: batches as pure functions: when a batch is expired or
  near its date, the order batches are used in (first-expiring first), which
  batches a quantity should come from, and what an item holds beyond its
  batches. The counter runs the same functions when it has no connection.
- `src/lib/count.ts`: stock counts as pure functions: the difference a counted
  part posts, when a count has gone out of date, which items posting would
  take below zero, and what a count comes to for its reviewer.
- `src/lib/transfer.ts`: transfers as pure functions: the number a transfer
  carries (the delivery challan's, at most sixteen characters), what a receipt
  comes to line by line, and what a transfer is worth at cost.

The API that uses them is `apps/api/src/app/inventory`. Every stock change in
the product is written by `InventoryService.post`, which moves the item's
figure and, when the row names a batch, the batch's figure in the same
transaction.

`node scripts/db/check-figures.mjs` compares every stored figure, and every
transfer, with the ledger rows behind it; CI runs it after the suites.

Run `nx test inventory` for the unit tests.
