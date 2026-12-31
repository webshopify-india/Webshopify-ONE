# ADR-035 — Customers, and kadan as a book of entries

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Tasks: WSO-058 (the book), WSO-059 (at the counter) · Features: F-CRM-001 to F-CRM-003, F-CRM-005 · Acceptance: AC-CRM-001 to AC-CRM-003, AC-POS-007

## Decision: the book (built)

1. **What someone owes is the sum of their entries and is stored nowhere else.** Entries are only added: the old balance (once), a bill on kadan, money received, goods returned, a correction. Above zero raises what is owed, below lowers it. A sum below zero is an advance the shop holds.
2. **An entry has an id given by whoever writes it.** Sent twice, it is one entry; the same id with another amount is refused. So neither a double click nor a lost answer writes a payment twice.
3. **A customer belongs to the shop, not to a branch**, and so does the account. The mobile number is one customer's in a shop; whoever types it again is led to that customer.
4. **Owner and manager** add customers and write down payments; **the accountant** reads; **corrections and removing a person are the owner's**. The cashier has no kadan page here; the counter will be their place.
5. **The limit is the shop's own figure for each customer.** Empty means that none was set. Above it the page says so. Whether a bill goes through is decided at the counter.
6. **The reminder is WhatsApp's own link** with the text in it, in the customer's language (RC-103). A person presses send. Nothing is sent by itself, with or without consent.
7. **Consent to messages about offers** is asked apart, off at first, dated, and taken back with one click. Reminders of a balance do not hang on it.
8. **A person can be forgotten** (DPDP Act; Compliance-Requirements §2.5) once nothing is owed: name, number, address and GSTIN go, the entries stay without a name. The audit log never holds these details, only which of them changed. A name on a bill already made stays, as part of a tax document.

## Decision: at the counter (built by WSO-059)

9. **The counter keeps the shop's customers itself**, names, numbers, limits and what they owe, in one file sealed like its own secret (on Windows: DPAPI), and finds them without internet. It learns who changed as it learns of items (ADR-026).
10. **What someone owes is the cloud's last figure and what this counter wrote since.** The counter notes which of its entries the cloud had taken before it asks for figures; those are in the answer and are counted no more, all others are added. So nothing is counted twice, and nothing is forgotten, in whatever order bills, answers and power cuts come. What another counter or the office wrote since the last figure it cannot know.
11. **Kadan is a way to pay a bill, whole or in part, and it is somebody's.** Shift + F8 with a bill on the screen; without one, the same key takes a payment on an account. The receipt says what is owed in all.
12. **Over the limit**, a manager or the owner allows it with a PIN, up to the sum shown, for this bill. Where nobody has a PIN the counter says it and takes it when told again: that is the owner's own counter. Someone new, written down at a counter with managers, has a limit of nothing until the owner sets one.
13. **A payment gets a numbered receipt** (`RNR2/27/000001`), which is no bill. Cash goes into the drawer and into the shift (ADR-033).
14. **Goods that come back** from a bill on an account are taken off that account first; cash is possible too.
15. **No bill is refused for its customer.** If their own message was lost, they are written down with the name on the bill. A new customer whose number is already another's is kept without the number, and the log names both.

## What is left

- Two customers who are one person cannot be joined yet.
- Two counters that are both without internet do not see each other's kadan; a limit can be passed that way. Both entries are in the book later.
- The name of the customer stands in the counter's store of bills, as a buyer's does, and is not sealed there.
- Interest and due dates are not kept. What a person wrote into a note or a reason is not removed when the person is forgotten.
