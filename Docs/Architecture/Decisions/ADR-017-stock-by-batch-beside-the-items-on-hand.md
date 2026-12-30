# ADR-017 — Stock by batch is a second figure beside the item's on-hand; first-expiring first is a suggestion that never blocks

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

WSO-039 builds batches and expiry (F-INV-005, REQ-RET-032, AC-INV-004): stock by batch, first-expiring first, and a list of what is near its expiry date or past it.

Since WSO-038 a purchase records the batch of each line (number, dates, MRP, cost) and every stock ledger row can name a batch. What did not exist was an answer to "how much of this batch is left?", and a rule for which batch stock leaves from.

Three facts shape the answer.

1. **A shop does not always know which batch it sold.** A pack scanned by its ordinary barcode says which item it is, not which batch. Only a 2D code carries the batch (GS1 element `10`, `Hardware-Compatibility.md`), and most packs in a maligai shop do not have one yet. So the counter has to put a sale down to a batch by rule, and the customer may have picked another pack from the shelf.
2. **The item's on-hand is already the figure the shop relies on.** The block on negative stock, the low-stock list and a count are decided on it, under a lock that makes two entries at the same moment wait for each other (WSO-026, WSO-038). That part is tested and must not become less certain.
3. **What the law asks.** Food marked "use by" or "expiry" shall not be sold after that date (Labelling and Display Regulations 2020, reg. 2(1)(u); Food Safety and Standards Act 2006, s.27(3)(a)). Storing first-expiring-first is required of food businesses but, since June 2026, expressly not of retailers (Licensing Regulations, Schedule 4, Part II, para 5.2.5 as substituted). Read on 2026-12-30: `Research-Verification-Log.md` RC-074 to RC-077, `Docs/Research/Raw/A5-food-expiry-dates.md`.

## Decision

### 1. A batch has a figure of its own, kept the same way as the item's

`inventory.batch_stock` (migration `0010_batch_stock.sql`) holds one row per location and batch: the sum of the ledger rows that name that batch. `InventoryService.post`, the one door every stock change goes through, raises or lowers it in the same transaction and the same way as the item's figure (one statement that adds, so two changes at the same moment cannot lose one another).

The item's figure (`inventory.stock_snapshot`) is unchanged and stays the figure every decision is taken on.

### 2. What an item holds beyond its batches is "stock without a batch"

It is worked out when asked for (the item's on-hand less the figures of its batches) and is not stored. It is above zero when stock came in without a batch, and below zero when more has left than the batches account for. Either way the item's figure is the one that is right, and a count by batch brings the split back in line.

### 3. When a batch is expired

Dates are calendar days in the shop's own time (India). A batch may be sold on its expiry date and counts as expired from the next day. A batch whose expiry date is today or within the shop's number of days is "near expiry"; that number is the setting `inventory.expiry_alert_days` (30 unless the owner changes it, 1 to 365).

This follows the plain wording of the two provisions, which act "after" the date. No provision names the last day of sale, so it is a product rule and not a statement of law (RC-076).

### 4. First-expiring first

The order is: batches with an expiry date, earliest first; then batches without one, in the order they arrived. Equal dates fall back to arrival and then to the batch's id, so the order never depends on chance.

For a quantity, `planFefo` answers where it should come from:

| Step | Rule |
| --- | --- |
| Batches past their date | Never suggested. Always reported, with what they still show, so that the counter can warn and the shelf can be cleared |
| Good batches, in order | Each gives at most what it shows; a figure at or below zero gives nothing |
| Stock without a batch | Comes after the batches, when it is above zero |
| What is still missing | Reported as "short". Whether it may still be sold is the shop's negative-stock setting, decided on the item as a whole |

The rules are pure functions in `libs/domain/inventory` (`batches.ts`). The API uses them (`GET /inventory/batches?variantId=…&qty=…`), and the counter will use the same functions when it has no connection.

### 5. The split by batch never blocks an entry

The negative-stock setting (`allow`, `warn`, `block`) is about the item. A batch's figure may go below zero whatever the setting says; it then gives nothing to a suggestion, and the screens say "count it".

Why: with sales put down to the batch that expires first, a batch's figure is the best the records can say, not a certainty. Refusing a truthful entry (goods of batch A really went back to the supplier) because the records had put earlier sales down to batch A would stop real work to protect a number that was a guess. The item's figure, which is certain as far as the records go, keeps its block.

### 6. Entries by hand name their batch

`POST /inventory/adjustments` takes `batchId` (a batch of the item, or `"none"` for the stock without a batch) or `batch` (number and dates of a batch that is first heard of now).

| Case | Rule |
| --- | --- |
| The item is kept by batch (`product.track_batches`) | Every entry names its part: a batch, or `"none"`. Opening stock needs a real batch. Otherwise the entry is refused (`BATCH_REQUIRED`) |
| The item is not kept by batch | An entry without a batch is about the item as a whole, as before. It may still name a batch that a purchase gave it |
| A count | Sets the figure of the part it names: that batch, the stock without a batch, or (no batch named) the whole item |
| A batch first heard of in the entry | Has to be coming in or being counted (opening stock, a count, an adjustment upwards). Nothing can be thrown away from a batch the records never had |
| A batch number that exists with other dates | Refused (`BATCH_MISMATCH`): a batch keeps its dates, as with purchases (ADR-015) |
| An entry decided on a figure that has since changed | The entry may say which figure it was decided on (`expectedOnHand`: of the batch, of the stock without a batch, or of the item, whichever it is about). If the records have moved on, it is refused (`STOCK_CHANGED`) and nothing is written. The write-off on the Expiry page always says so: two people writing off the same batch at the same moment do it once |

"Kept by batch" is a switch on the product (the form, the API, and a column `track_batches` in the import file). It can be turned on at any time; stock already there is then stock without a batch until it is counted by batch.

### 7. A batch belongs to one item of one shop, and the database says so

Every table that names a batch (`stock_movement`, `batch_stock`, `purchase_line`, `purchase_return_line`) now refers to it together with the shop and the item: `FOREIGN KEY (org_id, variant_id, batch_id)`. A row that puts a batch on another item, or on another shop's item, is refused by the database whatever the application does. Row-level security hides other shops' batches from a query, but a foreign key is checked without it, so this closes a gap that row-level security alone leaves.

`batch_stock` has forced row-level security like every shop table, and the application's role may insert and update it but not delete from it.

## What the person sees

- **Stock**: each item says what it holds past its date and near it. "Batches" lists the batches first-expiring first, with the stock without a batch on its own line. The entry form of an item with batches has a batch chooser, and "New batch…" for one that is first recorded now.
- **Expiry**: the batches that still show stock and are past their date or near it, the earliest first, with what they cost. How far ahead to look is the person's choice; how early to be warned is the owner's setting. A batch past its date is written off there in one entry that names it.
- **Dashboard**: one line when anything is past its date or near it, leading to the list.

## Limits

- **The counter is not built yet.** AC-INV-004 ("expired batches are flagged at the counter; FEFO suggests the earliest expiry") is met by the rules and the API, proved by tests. The screen that shows the flag to a cashier arrives with the POS (M07), together with the decision whether a sale of an expired batch is refused or only warned about.
- **A pack marked with month and year only.** The law allows that for a shelf life of more than three months (reg. 5(10)(b)(i)) and does not say whether such a pack may be sold until the month ends or only until it begins. The product stores a full date and asks the person for the last day they will sell it. Which day to propose is open (OD-030).
- **One number of days for the whole shop.** Bread and biscuits get the same warning period. A number per item or per category can follow if shops ask for it.
- **Batches are not moved between items or merged.** A batch typed under a wrong number is put right by counting the wrong one to zero and recording the right one.
- **No check yet that the figures still equal the ledger.** They are written in the same transaction, and the tests compare them after every scenario; a job that compares them every night belongs to the worker (as for the item's figure, WSO-026).
- **Medicines** have their own law (Drugs and Cosmetics Rules) and were not looked at.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| One table for both figures: the item's row split into one row per batch, with the item's on-hand as their sum | The design text once described it this way. It would have changed the row every lock and every decision rests on, turned "the item's figure" into a sum that has to be re-read under a lock, and needed a special row for stock without a batch. Two figures written together are simpler and leave the tested part alone |
| Work the batch figure out from the ledger each time | Correct, and slow at the counter: a sum over the whole history of the item for every scan. The stored figure is that same sum, kept up to date |
| Refuse an entry that takes a batch below zero when the shop blocks negative stock | See decision 5: it protects a guess by stopping real work. The item's figure keeps its block |
| Refuse to suggest anything when a batch past its date is still on the shelf | The counter must not stop for stock that is good. The expired batch is reported with every suggestion, and the expiry list is where it is cleared |
| Treat the expiry date itself as already expired | Stricter than the wording of the provisions, and it would mark goods as unsaleable a day early. The owner can choose to be warned earlier with the setting |
| Make "first-expiring first" compulsory | Not a duty of retailers since June 2026 (RC-077), and not knowable without a scan of the batch. It stays a suggestion |

## Consequences

- The counter (M07) gets what it needs for batches without new rules: the figures to sync and the functions to run offline.
- Stock counts (WSO-040) count by batch for items kept by batch: a count line names its part, as an entry by hand does now.
- Transfers (WSO-041) move a batch with its number: the same batch then has a figure at two locations, which the table already allows.
- A shop that never uses batches sees nothing new: an entry without a batch works as before.
- One more figure can drift from the ledger if code ever writes around `InventoryService.post`. The database does not allow the application to rewrite the ledger, and the tests compare both figures with it; the nightly comparison is still owed.
