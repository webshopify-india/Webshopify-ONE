# ADR-040 — The day book counts each rupee once

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-064 · Features: F-FIN-001, F-FIN-006 · Acceptance: AC-FIN-001, AC-FIN-003 (expenses)

## Decision

1. **The day book is worked out from the documents each time it is opened**: payments of bills, money given back for returns, kadan paid, suppliers paid, expenses. Nothing is posted anywhere, so that a bill that arrives late is in the day it belongs to.
2. **It is about money, not about sales.** A bill on kadan is no money until it is paid; what was sold and bought stands beside the sums. What was paid by cash, UPI, card, bank and cheque is kept apart.
3. **Money a counter took from its drawer is in no sum until somebody says what it was for.** One press makes it an expense, with the day, the amount and the branch the counter said; another says that it is none (to the bank, to the owner, or written down elsewhere already). The database allows one valid expense for each such movement. So the milk that was paid from the drawer is not counted twice.
4. **An expense is cancelled with a reason, never changed**, and stays to be seen (as ADR-015 has it for purchases). It is one of ten kinds; "other" needs words.
5. **Kadan paid and suppliers paid on the web now say at which branch.** Payments of before name none: they are in the book of the whole shop, and the book of one branch says how many are missing there.
6. **Owner and manager record, the accountant reads and takes the month as an Excel file.** A manager of some branches sees those only.

## What is left

- No balance: how much should be in the drawers, in the bank or with the owner is not known (F-FIN-007).
- Money of a drawer arrives when the shift is closed, not before.
- No picture of the receipt, and no GST on expenses: the tax on rent or electricity is not in the credit of the GST report.
- A payment to a supplier entered wrongly is still corrected on the account only (ADR-015); the day book keeps showing it.
- Bills of test counters are counted, as on the page Bills, and the page says how many.
- `journal_entry` of Database-Design is not built; the simple profit and loss (F-FIN-008) can be worked out in the same way.
