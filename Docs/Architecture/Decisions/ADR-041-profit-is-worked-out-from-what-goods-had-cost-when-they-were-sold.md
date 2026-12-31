# ADR-041 — Profit is worked out from what goods had cost when they were sold

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder and a chartered accountant to confirm · Task: WSO-065 · Feature: F-FIN-008 · Acceptance: AC-FIN-004

## Decision

1. **Profit of a month = sales − cost of the goods sold − goods written off − expenses.** Sales are without GST and less returns, by the day on the document, so that a bill that arrives late is in its own month.
2. **Every stock movement keeps what a unit cost at that moment** (`stock_movement.cost_price`): of the batch that went, else of the item. A cost price that changes tomorrow changes no month of the past. Goods that come back come back at the cost they went out with.
3. **Where no cost was known at the sale, the cost of now is taken; where there is none now either, the goods are named** with what they were sold for, as their whole price would count as profit.
4. **What a count or a correction of the stock found is shown and not counted.** The first count of a shop that never entered its opening stock would look like a big profit.
5. **Items are listed twice**: those that brought the most, and those sold below cost.
6. The report is for owner, manager and accountant, who may see cost prices; the Excel file (the months since April, and every item) for owner and accountant.

## What is left

- The cost is the last price paid, or the batch's, not an average; for an item without batches whose price rose, goods bought cheaper count at the new price.
- The cost is written when a bill reaches the cloud. A bill that arrives after a dearer purchase takes the dearer cost.
- Shortages found at a count are not in the profit; an owner who wants them there writes the goods off.
- Not in it: interest, depreciation, income tax, tax a shop under the composition scheme pays itself, kadan that will never be paid, and GST on expenses, which stands inside the expense.
- Bills of test counters count, as in the day book, and the page says how many.
- Movements of before this change have no cost of their own; the live site had no shop then.
