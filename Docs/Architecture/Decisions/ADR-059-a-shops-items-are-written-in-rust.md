# ADR-059 — A shop's items are written in Rust

Status: Accepted · Date: 2027-01-02 · Deciders: Founder (OD-036; the new order on 2027-01-02), engineering · Task: WSO-083 · Builds on ADR-054, ADR-057 and ADR-058 · Changes the order in ADR-056

## Decision

1. **Groups, items one by one and whole files of items are written by the engine**, under the addresses they had. Every change is one transaction with its note in the history, as before; of a file all is written or nothing.
2. **The shop's own barcodes stay with the API**: the scheme, the number an item is given, its code on the scale and what is scanned. The counter reads codes by the same rules, and these move with the counter's bills.
3. **The order of moving is changed.** Writing stock was to come next. Bills, purchases, transfers and counts all write stock through one piece of code, in one transaction each. Moved alone, that piece would stand twice, and a difference between the two would be a wrong stock or a wrong bill. So: items (this), then reports, then stock, purchases, bills and the arithmetic of GST together, last.
4. **The rules for a row stand twice, and are held together.** The browser shows its preview of a file by them, without asking the server; the engine decides by them. Both are tested against one list of 104 cases, `import.cases.json`. Whoever changes one without the other fails a test.
5. **Money is whole paise and quantities whole thousandths** in the engine.

## What is different for the user

- An SKU that another item has is now refused with words that say so, in Tamil and in English. Before, adding or changing one item that way ended in a failure of the server.
- Of two people who change one item at the same moment, the second sees what the first has done; before, the second could undo it without knowing.
- A price of more than ten digits is refused as a price; before, it was a failure of the server.

## Measured

On the company's server, with other work going on, in milliseconds: a file of 2,000 rows 930 to 1,271 before and 670 to 1,084 now; a new item 29 before and 22 now; a change 20 before and 21 now.

## Next

Reports, read in the same way.
