# ADR-036 — Where goods are supplied decides the tax; buyers with a GSTIN

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm; the accountant on points 2 and 3 (Compliance-Requirements §8, 12 and 15) · Task: WSO-060 · Closes: ISS-076, ISS-077 · Acceptance: AC-POS-008

## Decision

1. **A bill has a place of supply only when that is another State than the shop's.** Then the tax is IGST at the whole rate, and neither CGST nor SGST; the receipt names the State (CGST Rules, 46(n)). The price the buyer pays is the same. The database holds to it: one tax or the other two, never both.
2. **A buyer without registration** is supplied in the State of the address on the bill (IGST Act, section 10(1)(ca); RC-100). The counter asks for the State after the address; Enter takes the shop's own.
3. **A buyer with a GSTIN** is supplied where the way of the goods ends, whoever carries them (section 10(1)(a); RC-104). The counter asks where the goods go and proposes the State of the GSTIN. Someone who takes the goods along to use them here answers with the shop's State. No official word was found on a registered buyer who takes goods over the counter, so the person decides and the accountant is asked.
4. **Only a regular taxpayer sells to another State.** A shop under composition may not (CGST Act, section 10(2)(c)), and one without registration would have to register (section 24(i)). They are not asked, and such a bill is refused.
5. **A GSTIN is checked for its form and State.** Its last sign is worked out as widely used programs do it; no official text of that rule was found (RC-105). So a number that does not fit is asked again, and taken when it is confirmed. Whether it belongs to anyone only the GST portal knows.
6. **A buyer with a GSTIN needs the HSN code of every taxed item** (Notification 78/2020: it may be left out for other buyers only). The counter says which item lacks it before the money is taken.
7. **A return gives back the tax that was asked**, and keeps the buyer's registration and State; only name and address can be written anew.
8. **In the five Union territories of the CGST Act, section 2(114),** the tax beside CGST is called UTGST on the receipt. Delhi, Puducherry, and Jammu and Kashmir have SGST.

## How it is kept

- In the cloud: `igst` and `place_of_supply` on bills and credit notes, `igst` on their lines.
- At the counter, where the tables of a store in use are not rebuilt: a bill with a place keeps its IGST in the column of CGST, with nothing in that of SGST. Whatever reads the store gets IGST.
- A counter of before this sends no IGST, and its bills are taken as before. A counter with this needs a cloud that knows it: the cloud is released first.

## What is left

- **E-invoices.** A shop whose turnover asks for them (Compliance-Requirements §1) must register each bill to a buyer with a GSTIN on the portal. The counter does not do that, and such a shop must not bill those buyers with it (ISS-083).
- Supplies to a special economic zone and exports are IGST too, also within the State (IGST Act, section 7(5)). The counter does not know them.
- The GSTIN is typed for each bill; customers do not bring it along yet.
- An invoice on A4 for a business is not built.
