# ADR-029 — No bill is made with a date that cannot be right

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-052 · Acceptance: AC-SYNC-008 · Closes: ISS-079

## Context

The day of a bill decides its financial year, its number series and the GST period it belongs to, and the PC's clock decides the day. Shop PCs lose their clock: a flat battery on the board starts them in an earlier year.

## Decision

1. **Against the cloud's clock**, with every greeting: up to five minutes nothing is said; up to a day the counter says so and bills on; beyond a day it makes no bill until the date is put right. A person cannot overrule the cloud here.
2. **Without a line, against its own memory.** The counter keeps the latest moment that has passed: its last bill, or the cloud's time when it was last heard. A PC that is more than a day before that makes no bill. Here a person at the counter may say that the date is right (F11), for the case that an earlier bill was made with the wrong one.
3. **A PC put right is believed at once**, by comparing its clock with its running time. A PC that slept is not accused.
4. **What stands in the way of a bill is said before the money is taken**: a wrong date, a removed counter, missing details of the shop. The counter looks again when it saves.
5. **A counter's secret lasts a year from its last use**, not from the day it joined.

## What is left

- A clock that is ahead while there is no line cannot be told from time that has passed. It is found at the next greeting; bills made until then bear the wrong day and stay as they are.
- `Offline-Sync-Architecture.md` §7 wants a manager to confirm the date. The counter has no PINs yet (AC-POS-013), so for now it is whoever stands there.

## Alternative

- **Take the cloud's time for the bill and let the PC's be.** Then the receipt and the PC disagree, and without a line there is no such time.
