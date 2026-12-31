# ADR-037 — One sheet for A4, and links that carry their secret after the #

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-061 · Feature: F-POS-011 · Acceptance: AC-POS-011

## Decision

1. **One function works out the sheet** (`sheetOf`) from the saved bill or credit note, and one component draws it, at the counter, on the owner's page and behind a link. So all three show the same, and the same as the receipt; 300 random bills are held against it.
2. **A PDF is made by what prints anyway.** At the counter Ctrl + P shows the last bill or another by its number, and it goes to a printer of Windows or into a PDF, without internet. In the browser the print window saves a PDF. No library for PDFs is added, and Tamil comes out as on the screen.
3. **An invoice has up to three marked copies** (CGST Rules, 48(1)): for the buyer, the transporter and the shop. One, the buyer's, is proposed. A bill of supply, a cash memo and a credit note have no marks, as the rule speaks of invoices.
4. **A link shows one bill to whoever has it**, without signing in, for 30 days (`bills.share_days`, 1 to 365). A person sends it, by WhatsApp's own link (RC-103) or otherwise. The owner, a manager or the accountant can end all links of a bill at once.
5. **The secret stands after the #.** A browser sends that part to no server, so that it is in no log and in no address passed on to other sites. The page puts it into the body of its question. 24 random bytes; the database keeps a hash only. The shop's id in front of it says where to look, so that no search across shops is needed.
6. **Unknown, ended and expired links get the same answer.** The page is kept out of search engines.
7. **A business is known by its GSTIN after its first bill**: name and address are proposed from the customers, or from the last bill of this counter.

## What is left

- The counter does not make links; they need the bill in the cloud. The owner's page does.
- A link shows name and address of the buyer to whoever gets hold of it. The page that makes it says so.
- Where the receipt was printed as the original already, the A4 sheet for the buyer says original too. Whoever hands out both should take one back.
- The amount in words is not on the sheet; no rule read so far asks for it.
