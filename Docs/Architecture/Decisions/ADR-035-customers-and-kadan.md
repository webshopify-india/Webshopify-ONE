# ADR-035 — Customers, and kadan as a book of entries

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Tasks: WSO-058 (the book), next: kadan at the counter · Features: F-CRM-001 to F-CRM-003, F-CRM-005 · Acceptance: AC-CRM-001 to AC-CRM-003, in part

## Decision: the book (built)

1. **What someone owes is the sum of their entries and is stored nowhere else.** Entries are only added: the old balance (once), a bill on kadan, money received, goods returned, a correction. Above zero raises what is owed, below lowers it. A sum below zero is an advance the shop holds.
2. **An entry has an id given by whoever writes it.** Sent twice, it is one entry; the same id with another amount is refused. So neither a double click nor a lost answer writes a payment twice.
3. **A customer belongs to the shop, not to a branch**, and so does the account. The mobile number is one customer's in a shop; whoever types it again is led to that customer.
4. **Owner and manager** add customers and write down payments; **the accountant** reads; **corrections and removing a person are the owner's**. The cashier has no kadan page here; the counter will be their place.
5. **The limit is the shop's own figure for each customer.** Empty means that none was set. Above it the page says so. Whether a bill goes through is decided at the counter.
6. **The reminder is WhatsApp's own link** with the text in it, in the customer's language (RC-103). A person presses send. Nothing is sent by itself, with or without consent.
7. **Consent to messages about offers** is asked apart, off at first, dated, and taken back with one click. Reminders of a balance do not hang on it.
8. **A person can be forgotten** (DPDP Act; Compliance-Requirements §2.5) once nothing is owed: name, number, address and GSTIN go, the entries stay without a name. The audit log never holds these details, only which of them changed. A name on a bill already made stays, as part of a tax document.

## Decision: at the counter (next)

9. The counter keeps names, numbers, limits and last known balances of the customers, sealed as the PINs are (Security-Architecture §8), and finds them without internet.
10. Kadan is a way to pay a bill, whole or in part; it needs a customer. Over the limit, by the last known balance and what this counter added since, a manager or the owner allows it with a PIN; the entry names both.
11. The counter takes payments on an account into its drawer, and goods returned can lower what is owed. The entries go to the cloud with the bills, once each.

## What is left

- Kadan cannot be given at the counter yet: today the book holds old balances, payments and corrections.
- Interest and due dates are not kept.
- What a person wrote into a note or a reason is not removed when the person is forgotten.
