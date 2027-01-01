# ADR-055 — Orders on a shop's website, fetched and paid at the shop

Status: Accepted · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-079 · Features: first part of F-STORE-002, F-STORE-004 and F-STORE-006 · Builds on ADR-049, ADR-052 and ADR-054

## Decision

1. **A visitor writes quantities, looks at the total, gives a name and a mobile number, and sends.** No account and no code by SMS. Three pages without a script; nothing is kept before the order is sent.
2. **Fetched and paid at the shop.** No delivery and no payment online. An order is no bill: the bill is made at the counter as for any sale, with its tax and its stock.
3. **Closed until the shop opens it**, as an order that nobody reads is worse than none. An account that has run out takes none.
4. **Priced by the arithmetic of the bill.** The engine asks the API, which has it from the library the counter uses. Written down with the price of that moment.
5. **One order however often it is sent.** The page for checking gives it a name of its own, random and secret. The same name is the address where the shopper sees how it stands; only its hash is kept, and the logs leave it out. Whoever has the address sees neither name nor number.
6. **The shop takes, makes ready, hands over or declines**, each step only from where it is allowed; the shopper cancels until it is taken. Owner, manager and cashier may do it.
7. **Name, number and note are deleted 30 days after an order is over**; what was ordered stays. The engine does it every hour in all shops, through a function of the database that can do this one thing and tells only how many.
8. **Against play**: three open orders from one number, a hundred new ones for one shop, twenty forms a minute from one line, and a field that only programs fill in.

## What is left

- **No stock is set aside** (F-STORE-007): the shop looks before it takes an order, and the page says so.
- **A new order is seen only on the page and the first page.** No sound, no message to a phone, nothing at the counter yet.
- Whether the number belongs to whoever orders is not checked, before there is an SMS sender (OD-029). The shop calls.
- Delivery, times to fetch, payment online.
- **What the law asks of a shop that takes orders on a website** (ISS-090).
