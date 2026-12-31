# ADR-044 — One question a year about the turnover

Status: Accepted · Date: 2027-01-01 · Deciders: engineering; Founder and a chartered accountant to confirm · Task: WSO-068 · Closes: ISS-080, ISS-083 (as far as refusing goes) · Compliance-Requirements §1.7, §1.9

## Context

Two rules draw a line above five crore rupees, and they look at different years (RC-108). The digits of the HSN code go by the year before this one. E-invoices go by any year since 2017-18: whoever was above the line once makes them for good. A yes or no would be wrong for a shop that was above it some years ago.

## Decision

1. **The owner of a shop under regular GST is asked once, with three answers**: in no year; in an earlier year but not the last; in the last. No amount is asked for. The turnover is that of the PAN, all businesses together, and the question says so.
2. **It is asked again when a new financial year begins.** Until the new answer, the counters go by the old one.
3. **Above the line in the last year the counter prints six digits**, otherwise four. The page says how many taxed items lack them, and the GST report what was sold without.
4. **Where e-invoices are needed, the counter refuses taxed goods to a buyer with a GSTIN, sold or returned**, before any money is asked for. An invoice without its number is no invoice (rule 48(5)), and Webshopify One cannot fetch one yet. Goods without tax go on a bill of supply and need none; other customers are billed as always.
5. **As long as there is no answer, the same bills are refused** and nothing else. A shop does not stand still for a question.
6. The cloud does not refuse such a bill when a counter sends it: it was handed out, and the owner has to see it.

## What is left

- E-invoices themselves (F-FIN-011): an IRP or a GSP, a contract and a price.
- A bill to an ordinary customer whose items have too few digits is made all the same; it is said on the pages only.
- The thirty days for reporting, from a turnover of ten crore, and the QR code on bills to consumers, from five hundred crore, are not asked about.
- Exports and SEZ units are not sold to by the counter.
