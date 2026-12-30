# ADR-018 — A stock count is a document: counted against the figure of the moment, looked at, and posted once

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

WSO-040 builds stock count sessions (F-INV-008, REQ-RET-033, AC-INV-007: "a stock count posts variances as adjustments with the count as reference").

Until now a count was one entry by hand for one item: it set the item's on-hand to the figure typed (WSO-026), or a batch's figure (WSO-039). That is right for putting one number right. It is not how a shop counts a shelf: several people count many items over an hour or a day, the shop stays open and goes on selling, and the owner wants to see what is missing before the records are changed.

Four things can go wrong when a count takes time.

1. **The shop sells while it is counted.** If the count's figure is written over the records later, everything sold in between is counted twice or lost.
2. **The same figure is put right twice.** Someone corrects an item by hand after it was counted, and the count then corrects it again.
3. **People copy the records.** A person who sees "the records say 12" tends to write 12.
4. **A count is changed afterwards.** A posted count that can be edited is no evidence of what was found.

## Decision

### 1. A count is a document with three states

`inventory.stock_count` (migration `0011_stock_counts.sql`): `open`, then `posted` or `cancelled`. It has a number in the shop (1, 2, 3 …), an optional name in the shop's words ("Rack 3", "Month end"), and covers either every item or the items of one category. One count can be open in a branch at a time: two open counts of the same shelf would each post their difference.

### 2. A line is one part of an item, with the figure of the moment

`inventory.stock_count_line` holds, for one part, what was found (`counted_qty`) and what the records said of that part **at the moment it was written down** (`book_qty`). The figure is read under the same hold that every stock entry takes on its item (ADR-017), so no entry can slip in between.

The parts follow ADR-017: an item kept by batch is counted batch by batch, and its stock without a batch separately; any other item is counted as a whole, so that no stock is counted twice. A batch found on the shelf that the records never had is written down with its number and date.

Counting a part again replaces its line with the figures of that later moment. A line can be taken back while the count is open.

### 3. What is posted is the difference, not the counted figure

Posting writes `counted_qty - book_qty` for every line where it is not zero: one row in the stock ledger with the reason `count`, pointing at its line (`ref_type = 'stock_count_line'`), on the line's batch when it has one. A line that agrees with the records writes nothing.

Because the difference was fixed when the part was counted, sales and purchases made between counting and posting do not distort it: if one soap was missing when the shelf was counted and six arrive before the count is posted, posting takes one away and the six are still there.

Posting is all or nothing, in one transaction, by someone who answers for stock.

### 4. A count that has gone out of date is counted again, not posted

A line remembers how many corrections by hand the ledger held for its part when it was counted (`corrections_seen`): opening stock, an adjustment, wastage, a count, or a purchase taken back as entered by mistake. If there are more when the count is posted, the part's figure was put right another way in between; posting is refused (`COUNT_OUTDATED`) and names the parts to count again.

It is a number of ledger rows and not a time: the ledger only grows, while the clocks of two entries that wait for each other can cross.

Goods that really came or went (a purchase, a return to the supplier, later a sale or a transfer) do not make a count out of date. The reviewer is shown how much has moved since each part was counted.

A shop that blocks negative stock cannot post a count whose differences would take an item below zero given what is on hand now (`NEGATIVE_STOCK`): more has left since the count than the count found, so one of the two is wrong.

### 5. Whoever counts is not shown the records

| Who | Permission | May |
| --- | --- | --- |
| Whoever counts (manager, cashier, staff; owners hold everything) | `inventory.count.enter` | Write lines on an open count. The API sends them no figure of the records, no difference and no total |
| Whoever answers for the books (manager, accountant) | `inventory.count.review` | See what the records said, the differences, what has moved since, and what the count comes to at cost |
| Whoever answers for stock (manager) | `inventory.stock.adjust` | Start a count, post it, cancel it |

On the screen the records stay out of sight for a reviewer too until they ask for them, and posting shows them first.

### 6. A closed count is final, and the database says so

Two triggers enforce it, because the application has to be able to write a count while it is open: a count that is posted or cancelled cannot be changed, and what an open count covers cannot be changed either; a line can be written, changed or removed only while its count is open, and keeps the part it was written for. A count is never deleted (no privilege). The security baseline finds both triggers in place and switched on (SB-04).

A cancelled count posts nothing and stays on the list with its reason and its number.

## Limits

- **A shelf is a name, not a place.** The task says "count by shelf or category". Items are not assigned to shelves, so a count of a shelf is a count with that name over a category or over everything, where the person writes down what stands on that shelf. Parts not written down are left as they are.
- **Late entries.** If goods that were on the shelf when it was counted are entered in the records only afterwards (a purchase bill typed the next day), the count's difference includes them and the bill adds them again. The reviewer sees "moved since counted" and should count such an item again. The product cannot know which came first; the usual rule is to enter what has arrived before counting.
- **Bills made at an offline counter** reach the records when the counter syncs. Until the POS exists there are none; how a count treats bills that arrive late is decided with the POS and its sync (M07).
- **No partial posting.** A count is posted whole. To leave a doubtful item out, take its line back before posting.
- **One open count per branch**, and one location per branch as everywhere in R1.
- **No approval step between two people.** One person with the right permission can count, review and post. A shop that wants two people uses the two roles.
- **The count's value is at each item's current cost price**, not at the cost of the batch.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Freeze stock while counting (no sales until the count is posted) | A maligai shop does not close to count. The product must stay right while the counter sells |
| Write the counted figure over the records at posting | Loses or doubles everything sold in between (context, point 1) |
| Take one picture of all figures when the count starts, and compare with it at the end | Right only if everything is counted at that instant. A shelf counted at four in the afternoon would be compared with the figure of ten in the morning |
| Decide "out of date" by comparing times | The time a ledger row carries is when its entry began, which can be earlier than a line written while that entry waited. A number of rows cannot cross |
| Let a posted count be reopened | Then it is no evidence. A mistake is put right by a new count, as a wrong bill is by a new bill (ADR-015) |
| Show the records to whoever counts, to save typing | It saves the counting too (context, point 3) |

## Consequences

- The single entry "count" on the stock page stays, for putting one figure right on the spot. It is a correction by hand, so it makes an open count of that part out of date, which is the right answer.
- The counter (M07) can offer counting on its own screen with the same rules; a count line needs a connection, because it has to read the figure of the moment.
- Transfers (WSO-041) and sales post real movements and need nothing from counts.
- One more table names a batch together with its shop and item (SB-39), and the baseline checks that a closed count stays closed (SB-04).
