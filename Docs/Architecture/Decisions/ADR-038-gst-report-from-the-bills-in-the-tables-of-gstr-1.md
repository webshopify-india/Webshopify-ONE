# ADR-038 — The GST report comes from the bills, in the tables of GSTR-1

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder and a chartered accountant to confirm · Task: WSO-062 · Features: F-FIN-002 (sales), F-FIN-004 (Excel) · Acceptance: AC-FIN-002

## Decision

1. **One pure function (`gstr1`) turns the saved bills and credit notes of a month or a quarter into the tables of the form.** Nothing is kept in between: a bill that arrives late is in the figures the next time somebody looks.
2. **What goes where** follows rule 59(4) of the CGST Rules and the portal's manual (RC-106): buyers with a GSTIN bill by bill (4A); buyers without one, in another State and above one lakh, bill by bill (5); all others by State and rate, less returns (7); goods at 0% by themselves (8); credit notes where the bill they lower was listed (9B); by HSN and rate, for buyers with and without a GSTIN apart (12); the numbers used (13). The limit of one lakh stands with its date, and the one before it.
3. **Table 12 is less returns.** The portal compares it with tables 4, 5, 7, 8 and 9B, and the test does the same over 300 random months.
4. **What may be missing is said first**: numbers used at a counter that have not arrived, counters not heard of, messages not taken, goods without an HSN code, sales before the shop had its GSTIN.
5. **Bills of test counters are left out** until somebody asks for them; the file's name then begins with TEST.
6. **The Excel file is written by some hundred lines of our own**, without a new dependency: text, numbers and four formats. Its words are English, those of the portal, where the accountant compares them. Amounts are numbers, not text.
7. **Owner, manager and accountant see the report; the file is for owner and accountant**, and each taking is written down. It works in a read-only account too: the figures are the shop's.

## What is left

- An accountant has not compared it with a computation of their own; AC-FIN-002 asks for that. Questions 16 to 18 in Compliance-Requirements §8.
- No JSON for the portal and no file for its offline tool: neither the format nor the tool's template could be read from an official source. The figures are typed or compared by hand until then.
- GSTR-3B, the purchase register, advances, exports, amendments of earlier periods, sales through e-commerce operators, and the forms of shops under the composition scheme.
- Whether goods at 0% are exempt or nil rated is read from the product as it is today; the bill does not say.
- The period is not closed after filing (`gst_period` in Database-Design): a bill that arrives after the filing changes the month, and nobody is told.
