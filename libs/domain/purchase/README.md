# purchase

Suppliers, purchase bills received into stock, purchase returns, payments to
suppliers and the supplier ledger (Database-Design §purchase, WSO-038, ADR-015).

- `src/lib/db/schema.ts`: the tables of PostgreSQL schema `purchase`, created by
  `infra/db/migrations/0008_purchases.sql` with row-level security. Purchase
  documents are final: the application can insert them and cannot change or
  delete them. A bill entered by mistake is cancelled (three columns that may
  be written once) and entered again; a balance is corrected by a ledger row
  of its own.
- `src/lib/pricing.ts`: the arithmetic of a purchase, as pure functions: a line's
  taxable value and GST, a bill's totals, what a unit cost the shop, a return's
  amounts, the sign a ledger row carries, and what is owed to a supplier. No
  rates inside: they come from the tax schedule in the database.

The API that uses them is `apps/api/src/app/purchases`; stock goes in and out
through `InventoryService.post`, which every stock change in the product uses.

Run `nx test purchase` for the unit tests.
