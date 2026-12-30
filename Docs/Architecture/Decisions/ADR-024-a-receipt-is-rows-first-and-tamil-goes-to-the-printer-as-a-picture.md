# ADR-024 — A receipt is made from the saved bill as rows; English goes to the printer in its own letters, Tamil as a picture

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-006 · Acceptance: AC-POS-008, AC-POS-010

## Context

A bill sold over the counter is printed on 80 mm or 58 mm paper, in Tamil or English. No printer checked has Tamil letters (`Hardware-Compatibility.md` §1). What a bill must say is law: Rules 46, 46A, 48 and 49 of the CGST Rules, read whole for this decision in the saved texts (`Docs/Research/Raw/A2-sources/`), and the FSSAI orders of 2021.

## Decision

1. **The kind of document follows from the shop and the goods**, never from the cashier: tax invoice, bill of supply, invoice-cum-bill of supply, or cash memo without registration. Goods at a nil rate count as exempt. A shop under composition or without registration is asked for no tax anywhere, and the store refuses such a bill if it carries tax.
2. **From ₹50,000 of taxable value on the store refuses a bill without the buyer's name, address and State** (rule 46(e)). Since part 6 the screen asks for them before it takes the money, and any smaller bill can name its buyer too (rule 46(f)).
   **A buyer whose address is in another State is refused**, however small the bill: naming that State on the bill moves the place of supply there (IGST Act, section 10(1)(ca), since 2023-10-01), and the tax would be IGST, which the counter does not work out yet (ISS-076). A bill that names nobody is supplied where the shop is.
3. **A bill keeps what its receipt needs**: the shop as it was that day, each line's unit and Tamil name, the cash handed over. It prints the same in a year.
4. **A receipt is rows first** (`receipt.ts`), without any idea of a printer. Whoever prints breaks lines that are too wide; nothing is cut off.
5. **Plain letters go as text, anything else as a picture** (`GS v 0`, in bands of 128 rows). The window draws the picture, because it can shape Tamil; the counter's process sends it. This works the same in Electron and Tauri.
6. **Printing never touches the bill.** The bill is saved first. If the receipt does not go, the screen says that the bill is saved and must not be billed again, until F9 has printed it or Esc puts the message aside.
7. **From the second receipt on it says COPY.** The drawer opens only for the first receipt of a bill with cash in it.

## What is not known

- No real printer has seen any of this. The tests read the bytes back with a stand-in (`testing/printer.ts`), which proves that the commands are well formed and not that a given model obeys them.
- **No paper is not noticed.** The counter knows that the bytes were handed over, not that they were printed. Printers can be asked for their state; that needs one to try.
- A Windows printer that is reached only through its driver (USB without a port) had no road when this was written; it has one since ADR-025.
- For the accountant (`Compliance-Requirements.md` §8, items 9 and 10): the signature line, and "Original for recipient" with the shop's own copy kept electronically.

## Alternatives

- **Everything as a picture.** One road instead of two. Rejected: an English receipt of ten lines is 2 KB as letters and some 130 KB as a picture, which matters on slow printers.
- **The Windows driver for all.** Shapes Tamil, but gives up the drawer, the knife and speed; it stays as the fallback for printers without ESC/POS.
