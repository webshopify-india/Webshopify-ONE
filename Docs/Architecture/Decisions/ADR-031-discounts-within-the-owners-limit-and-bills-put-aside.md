# ADR-031 — Discounts within the owner's limit, and bills put aside

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-054 · Features: F-POS-004, F-POS-005 · Acceptance: AC-POS-004 (in part), AC-POS-005

## Decision

1. **A discount belongs to the sale and is on the bill**, so it lowers the taxable value (CGST Act, section 15(3)(a), read in the saved text of the Act). It is a percentage or an amount, on an item or on the whole bill.
2. **A discount on the whole bill is shared among the lines** by what is left of each after its own discount, to the paisa. Every rate of tax gives up its part, and the cloud needs to know nothing new: a line carries its discount as before.
3. **The owner says how much a counter may take off** (`bills.discount_percent`, 0 to 90, on the counters' page). It holds for each item and for the bill altogether. **Until the owner says something it is nothing.** The window asks within it, and the counter refuses more whatever the window says.
4. **More than the limit is not possible yet.** AC-POS-004 lets a manager allow it with a PIN and records both persons; the counter has no PINs (AC-POS-013). *Since WSO-055 it is: ADR-032.*
5. **A bill can be put aside** (F5) with items, buyer and discounts, and taken back, on the disk in one step: it is on the screen or aside, never both and never neither. It has no number yet. Taken back, it has the prices and rates of that moment.
6. **What is scanned while a bill goes aside waits** and is on the next bill. With the list of bills open, a scan starts a new bill; only Enter alone takes one back.

## What is left

- Who gave a discount is not recorded, as the counter does not know who stands there.
- Bills put aside stay until they are taken back. To drop one, take it back and remove its items.
- They belong to this counter and are not in the cloud or in the second copy (ADR-028): they are no bills yet.
