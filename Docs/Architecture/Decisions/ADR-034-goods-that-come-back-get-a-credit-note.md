# ADR-034 — Goods that come back get a credit note of the counter

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm; two questions to the accountant (Compliance-Requirements §8, 13 and 14) · Task: WSO-057 · Features: F-POS-006, F-FIN-003 · Acceptance: AC-POS-006 (the ledger of a buyer's kadan comes with kadan)

## Decision

1. **The bill is never touched.** A return is a document of its own, the credit note, numbered at the counter in its own series (`CNR2/27/000001`), final like a bill, and made without internet.
2. **It says what rule 53(1A) of the CGST Rules asks for** (RC-102): the shop, that it is a credit note, its number and date, the bill's number and date, the buyer, the value, rate and tax given back, and a place for the signature. The rule names the buyer without a least amount, so a registered shop's credit note always asks for name and address. An unregistered shop's does not.
3. **What is given back follows from the bill**: the price paid, less the discounts given, and not today's price. Each amount is the line's share up to now less its share up to the last return, so that all parts of a bill together are the bill to the paisa.
4. **No more of a line can come back than was sold.** The counter holds to it, and the cloud works every credit note out again from its own copy of the bill and refuses one that differs (`SUM`), that brings back too much (`RETURNED`), or whose bill is not there (`BILL`).
5. **Where the shop has a manager or owner with a PIN, one of them allows each return** (ADR-032), whoever stands at the counter. Reason, maker and approver are recorded, and every return is in the audit log.
6. **Goods go back into the batches the bill took them from**, the one that expires last first. Goods that cannot be sold again come in and go out as wastage at once.
7. **Money goes back in cash, by UPI or to the card.** The counter only writes down UPI and card; the shop sends that money itself. Cash leaves the drawer, and the shift expects that much less (ADR-033).
8. **An exchange is a return and a new bill**, two documents.
9. **After 30 November following the bill's financial year** the tax can no longer be taken back (section 34(2)); the counter then makes no credit note for a bill with tax.
10. **The owner sees returns beside the takings**, not taken off them: the day's sales stay what the bills say.

## What is left

- Only bills of the same counter can be returned there. Bills of another counter, or of a PC that was replaced, need a question to the cloud.
- A bill from before a discount was entered wrongly, or a price put right without goods coming back, is not covered: a credit note here always brings goods back.
- A cash refund for a bill that was paid by UPI is possible; the shop decides. The credit note says how it was given back.
- Debit notes (`D`) are not built.
