# ADR-039 — The summary for GSTR-3B is there to be compared

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder and a chartered accountant to confirm · Task: WSO-063 · Features: F-FIN-005, F-FIN-002 (purchases) · Acceptance: AC-FIN-002

## Decision

1. **The report shows tables 3.1(a), 3.1(c), 3.2, 4(A)(5) and 5 from the shop's own books, and says that the portal fills them in itself**: the sales side from GSTR-1, the credit from GSTR-2B (RC-107). What differs is what the accountant has to look at.
2. **No amount to be paid is worked out.** It hangs on GSTR-2B, on the balance of the credit ledger and on what has to be given up; a figure of ours would look surer than it is.
3. **Input tax credit counts the tax on bills of suppliers whose GSTIN is known, by the date of the bill, less goods sent back** (section 16(2)(a)). Tax on bills of a supplier without a GSTIN is named and not counted. Cancelled bills are none.
4. **Credit is shown only where the period's registration is the one the shop has now**, under the regular scheme. Tax paid while it had none is no credit of this registration.
5. **A negative month is shown as negative**, where the portal writes zero.
6. **The Excel file has a purchase register**, a line for each bill and return, to be held against GSTR-2B.

## What is left

- GSTR-2B is not read in; the comparison is made by eye.
- Not taken off the credit: goods lost, written off or used by the shop, blocked credit (section 17(5)), and bills not paid within 180 days (section 16(2), rule 37). The file says so. Question 19 to the accountant.
- Reverse charge, imports, and expenses that are no goods (rent, electricity): the shop's books do not hold them yet.
- A supplier's GSTIN and State are read as they are today, not as on the day of the bill.
