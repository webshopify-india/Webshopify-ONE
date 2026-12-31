# ADR-027 — The cloud receives a counter's bills; it does not approve them

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-052 · Builds on: ADR-004, ADR-017, ADR-026

## Context

A bill is final when the counter has saved it: the buyer has it in hand and the goods are gone. The cloud has to end up with every bill once, with its stock, over a line that drops messages and answers.

## Decision

1. **One message, one transaction.** Its key, the bill with lines and payments, and the stock it took are written together or not at all. A message that comes again is known by its key and answered "duplicate", also when two of the same arrive at once.
2. **Bills are written once.** The application's database role may add bills, lines, payments and answers and may not change or delete them. The database itself refuses a bill whose lines or payments do not add up, a second bill with the same number, and a second place in the same series (migration 0017).
3. **Only damage is refused**: something that is no bill, does not add up, bears a number of no series of that counter or one that another bill has, or names an item of another shop. A price, a tax or a missing buyer is not the cloud's to refuse. A refused message is kept whole, goes into the audit log, is told to the counter, and holds up nothing behind it. The same number on another bill is the first sign of a counter copied to a second PC (F9).
4. **A failure of ours gets no answer**, so the counter sends that message again; the others are answered.
5. **Stock goes down whatever the figures say**, also below zero and also where the shop blocks such entries: the setting is for entries a person can still correct. It is taken from the batch that expires first on the day of the bill, then from stock without a batch.
6. **A read-only account's bills are taken** (ADR-012): they were made and handed out.
7. **The cloud keeps the shop as the bill named it.** It is the shop's own copy of the document.
8. **A cloud that lost bills gets them again.** With every greeting the counter names the last bill it was told is safe. If the cloud does not have it, as after a restored backup, the counter sends all its bills once more, and those that are there are known by their keys. This closes the gap of up to a day that ADR-013 states, for bills made at a counter that still exists.
9. Bills go right after they are saved, twenty at a time at most.

## Measured

5,000 bills of seven days with 1 to 19 lines each, handed to the real API over a line that lost 15 % of the batches before and 20 % of the answers after, with restarts of the counter (`apps/pos-desktop/e2e/replay.ts`): see `Technology-Benchmark-Report.md` §8.

## What is not there yet

A page that shows the bills and the refused messages to the owner (next part of WSO-052); a way to put a refused message right; returns and credit notes; the report on prices that changed while a counter was away (AC-SYNC-004); the chain of hashes (AC-SYNC-007); the clock (AC-SYNC-008); a new code for a replaced PC (ISS-078). A counter that is removed keeps the bills it has not sent, and there is no way yet to bring them in (ISS-081).

## Alternatives

- **Check everything again and refuse what looks wrong.** The bill exists all the same; the cloud would only not know of it.
- **Take the message first and work it off later.** Quicker for the counter, and a second place where a bill can be stuck. Not needed at some 25 ms a bill.
