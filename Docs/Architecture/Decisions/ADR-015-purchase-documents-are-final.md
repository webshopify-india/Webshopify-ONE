# ADR-015 — Purchase documents are final; mistakes are put right by new entries; what an item cost depends on the shop's GST status

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

WSO-038 builds suppliers, purchase bills, goods receipt, purchase returns, payments to suppliers and the supplier ledger (F-PUR-001 to F-PUR-004; AC-PUR-001 to AC-PUR-003).

Entering one purchase bill changes four things at once: the stock of each item, its batch, its cost price, and what the shop owes the supplier. The stock ledger is already a permanent history (WSO-026). If a bill could be edited afterwards, all four would have to be worked out again, and figures that someone has already read, and later a GST return that was already filed, would change without a trace.

People still make mistakes: a quantity with one zero too many, the wrong supplier, the same bill typed twice, a payment keyed wrongly. The product needs a way to put each of these right that a shop owner understands and that leaves the history readable.

Shops are of three kinds under GST (regular, composition, unregistered), and what a purchase really costs them differs.

## Decision

### 1. Entering a bill receives the goods, in one step

`POST /purchases/bills` writes, in one database transaction: the bill and its lines, the goods receipt, one stock ledger row per line (reason `purchase`, pointing at the line), the batch when the line names one, the item's cost price, and the supplier's ledger row. Either all of it is saved or none of it.

The form shows the amounts while the person types by asking the API (`POST /purchases/bills/preview`), which runs the same check and the same arithmetic without writing. What is shown is what will be saved.

### 2. Documents are final, and the database enforces it

The application's database role cannot change or delete these rows (`REVOKE UPDATE, DELETE`, migration `0008_purchases.sql`):

| Table | The application may |
| --- | --- |
| `purchase_bill` | insert; afterwards write only `cancelled_at`, `cancelled_by`, `cancel_reason` (a column-level grant), and only once (a trigger refuses any change to a cancelled bill) |
| `purchase_line`, `goods_receipt`, `purchase_return`, `purchase_return_line`, `supplier_payment`, `supplier_ledger_entry` | insert only |
| `supplier` | insert and update; never delete (a supplier is made inactive) |
| `inventory.batch` | insert and update (cost and MRP are brought up to date); never delete |

### 3. A mistake is put right by a new entry

| What happened | Put right by | What is written |
| --- | --- | --- |
| Goods went back to the supplier | **A return** against the bill (`POST /purchases/bills/:id/returns`) | Stock out under reason `purchase_return`; a ledger row `return` naming the return, and so the bill. Amounts are the bill's own, in proportion; the last part of a line takes what is left, so parts add up to the line exactly |
| The bill was entered wrongly (quantity, price, supplier, typed twice) | **Cancel it and enter it again** (`POST /purchases/bills/:id/cancel`, with a reason) | Stock out under reason `purchase` with the sign turned, pointing at the same line; a ledger row `cancellation` for the bill's whole total, round-off included; each item's cost price back to what it was before the bill, if this bill was the last to set it; the bill marked cancelled, for good |
| A payment or an opening balance was typed wrongly, or the supplier allowed a discount afterwards | **A correction** on the supplier's account, by the owner (`POST /purchases/suppliers/:id/adjustments`, with a reason) | A ledger row `adjustment`, signed: positive means the shop owes more |

Rules that keep these apart:

- A cancelled bill stays readable and nothing more can be done with it. Its number can be entered again: the unique index that stops a bill being entered twice counts only bills that are not cancelled.
- A bill with returns cannot be cancelled. Goods that went back were real; such a bill is put right by further returns.
- A return or a cancellation takes stock out, so the shop's negative-stock setting applies: with `block`, goods that are no longer on the shelf cannot be sent back or cancelled away.
- The stock ledger reads correctly by reason: the rows under `purchase` add up to what was really bought, because a cancellation is entered under the same reason with the sign turned.

### 4. What the shop owes is the sum of the supplier's ledger

One row per event; positive raises what the shop owes, negative lowers it. The database checks the sign by kind: a `bill` is positive; a `payment`, a `return` and a `cancellation` are negative; an `opening` balance and an `adjustment` are signed by the person. Dues are never stored: they are the sum of the rows, so they cannot drift (AC-PUR-003). A negative sum is an advance the supplier holds.

### 5. Tax on a purchase

- A bill either carries GST lines (`gst`, a tax invoice) or none (`none`, a bill of supply or an unregistered supplier's bill). The form proposes the first for a regular GST supplier and the second otherwise; a bill cannot carry GST when the supplier has no GSTIN.
- The rate of each item is the one in force on the bill's date, from the tax schedule (ADR-010). Nothing about rates is written in code.
- When the supplier's State differs from the branch's, the tax is IGST; otherwise it is CGST and SGST in equal halves.
- The supplier's bill may state prices that already include the tax; the taxable value is then worked back from the price.
- A round-off of up to one rupee either way is kept as its own figure.

### 6. What an item cost

| The shop is | One unit cost | Why |
| --- | --- | --- |
| A regular GST taxpayer | The taxable value of the line divided by the quantity (tax left out) | The shop takes credit for the tax it paid, so the tax is not a cost |
| Under the composition scheme | The line total divided by the quantity (tax included) | A composition taxpayer has no input tax credit (`Compliance-Requirements.md` §1.3) |
| Not registered | The line total divided by the quantity (tax included) | `[UNVERIFIED: only a person registered under GST may take input tax credit (CGST Act 2017, s.16(1)); the official text could not be fetched on 2026-12-30, see Research-Verification-Log RC-072]` |

This figure is kept on the purchase line and on the stock ledger row to four decimals, and becomes the item's cost price (two decimals), which is therefore "what it was last bought for".

### 7. Two people saving at the same moment

| Case | What holds |
| --- | --- |
| The same bill entered twice at once | The unique index stops the second; the API answers `DUPLICATE_BILL` (409), as the check that looks first would have |
| Two returns, or a return and a cancellation, of one bill at once | Each holds the bill's row until it is written (`SELECT … FOR UPDATE`, which the column-level grant makes possible); the second is worked out from what the first left |
| Two entries that touch the same items | Every entry takes the on-hand rows of its items in one fixed order before writing (`InventoryService.lockItems`), so they wait for each other instead of deadlocking, and a block on negative stock or a count is decided on a figure that cannot move underneath it |
| The same new batch or the same new supplier at once | The unique index decides; the second goes on with the first one's batch, or is told the name is taken |

Each of these has a test that fails when the protection is taken out (`TEST_LOG.md`, WSO-038).

### 8. Who may do what

| Permission | Owner | Manager | Accountant | Cashier, staff |
| --- | --- | --- | --- | --- |
| `purchase.view` (suppliers, statements, bills) | yes | yes | yes | no |
| `purchase.supplier.manage` | yes | yes | no | no |
| `purchase.bill.create` (enter, return, cancel) | yes | yes | no | no |
| `purchase.payment.record` | yes | yes | no | no |
| `purchase.ledger.adjust` (correct a balance) | yes | no | no | no |

Every one of these actions is written to the audit log with the person and, where one is asked for, the reason.

## Limits

- **One receipt per bill, into the branch's default location.** Receiving into a godown comes with transfers between locations (WSO-041); goods of one bill that arrive in parts are not planned yet.
- **A wrong payment is corrected on the account only.** When the cash and bank book is built (M10), a payment will need a reversal document of its own that also moves the money back.
- **Cost price is the last purchase cost.** Weighted average or first-in-first-out valuation is not built; the ledger keeps what each lot cost so that it can be.
- **Credit the law does not allow is not modelled.** Every purchase of a regular taxpayer is costed without its tax, also where credit is blocked or lost; reverse charge is not handled. These belong to the GST reports (M10).
- **No purchase orders**, and a supplier's credit note is recorded as a return, not as a document of its own.
- **A bill cannot be dated in the future**; dating one into a tax period that is already closed is not refused yet, because periods arrive with the GST reports.
- **Cancelling leaves the batch record** in place with nothing in it.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Bills that can be edited, with an audit trail | Stock, cost, dues and later tax figures would change after they were read; the trail would have to be consulted to trust any report |
| Delete a wrong bill | Erases the evidence of the mistake and of who made it |
| Correct a wrong bill by returning everything on it | The round-off stays on the account, the correction would later be reported as a debit note that never existed, and the bill's number could not be entered again |
| A status column the application may update freely | "Cancelled" could be undone, and a status is one careless `UPDATE` away from other columns; a column-level grant and a trigger give exactly one allowed change |
| Locks by name (advisory locks) | Work without any right on the table, but nothing ties them to the rows they protect; holding the row itself is plainer |
| Cost price always without tax | Understates what a composition or unregistered shop paid by the whole tax |
| Dues stored on the supplier and updated | A second copy that can disagree with the ledger |

## Consequences

- A shop owner can trust that a purchase, once saved, reads the same forever, and can see every correction and its reason.
- Stock, cost and dues stay in step because one transaction writes all of them and nothing rewrites them.
- Batches and expiry (WSO-039) build on `inventory.batch`, which purchases now fill; GST purchase reports (M10) can read bills that are not cancelled and returns as they stand.
- The same pattern is the model for sales: a bill is final, and a mistake is a void or a credit note (`Database-Design.md`, sales).

How the tables look: `Docs/Architecture/Database-Design.md`, purchase. The screens: `Docs/Design/screens/admin/15-suppliers`, `16-purchase-new`, `17-purchase`, `18-purchase-cancel`, `19-purchase-cancelled`, `20-purchases`.
