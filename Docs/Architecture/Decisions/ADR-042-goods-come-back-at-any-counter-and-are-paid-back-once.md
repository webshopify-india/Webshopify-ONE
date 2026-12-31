# ADR-042 — Goods come back at any counter, and are paid back once

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-066 · Closes: ISS-082 · Feature: F-POS-006 · Changes: ADR-034 (first point of "What is left")

## Decision

1. **A counter finds the bills of all counters of the shop by their number**, also those of a removed counter or of another branch. They are in the cloud, so this needs a connection; for its own bills a counter needs none, as before.
2. **The money goes out only after the cloud was asked once more.** For a bill of another counter without an answer no money is given. For a bill of its own the counter waits three seconds for an answer and then goes by what it knows.
3. **The counter that sold the goods is told of what came back elsewhere** at every call, twice a minute, and keeps it. It gives nothing back twice, also when the line is down later.
4. **If the selling counter has not been heard of for five minutes, the page says since when**: goods may have come back there that nobody else knows of. Whoever stands there asks for the bill itself.
5. **The cloud has the last word.** It works each credit note out from the bill and from all that came back, one at a time for each bill, and refuses what is too much. The owner sees refused messages on the page Bills.
6. **Goods go into the stock of the branch they came to**, at the cost they went out with. Kadan is lowered on the account of the bill's customer.
7. **At least four signs of the number are asked for**, and at most eight bills are shown, so that nobody leafs through the shop's bills. The buyer's name is shown, as on the counter's own list.
8. **Test bills and real ones do not mix.**
9. The store of a counter tied each credit note to a bill of its own. The tie is taken away when the store is opened by the new version, whole or not at all.

## What is left

- Two counters that ask within the same second both give money; the cloud takes one credit note and refuses the other. The same can happen when the selling counter was off the line before the goods came back elsewhere, and somebody brings the bill there again before it is back.
- A refused credit note has to be settled by a person: there is no button for it.
- A bill that has not reached the cloud can be returned at its own counter only.
- The cloud has to be released before a new installer: an older cloud does not know the question, and the counter then says that there is no connection.
