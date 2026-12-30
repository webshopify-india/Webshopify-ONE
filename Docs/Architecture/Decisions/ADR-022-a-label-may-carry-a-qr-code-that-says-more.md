# ADR-022 — A label carries a barcode or a QR code, as the person printing chooses; the QR code says the item and what else the label knows

Status: Accepted · Date: 2026-12-30 · Deciders: the owner (the choice, OD-033); engineering (the format); Founder to confirm

## Context

ADR-021 printed labels with a barcode only and put the QR code off: the GS1 standard does not allow a shop's own number in a 2D code with application identifiers, and a 2D code of our own would be a format the counter must then read for good.

On 2026-12-30 the owner decided that the person printing a label chooses between a barcode and a QR code, and asked which of the two holds more (OD-033). So the format is decided now, with what was read for it (`Docs/Research/Raw/A8-shop-barcodes-and-pack-labels.md` §7, RC-094 and RC-095).

What each holds on a label 50 mm wide:

| Code | What it holds |
| --- | --- |
| EAN-13, the barcode on our labels | 13 digits, always: the item's number and nothing else |
| Code 128, for a barcode that is not a number | About 6 letters or 12 digits at a bar width a scanner reads |
| QR code, 33 modules a side (20.5 mm with its quiet zone) | 149 digits, or 90 capital letters and digits, or 62 bytes |
| QR code, the largest there is (177 modules a side) | 7,089 digits, or 4,296 capital letters and digits, or 2,953 bytes |

A barcode is read by every scanner. A QR code needs a scanner that takes a picture (a 2D scanner) or a phone; the laser scanners many shops own read bars only.

## Decision

### 1. The person printing chooses

The Labels page asks "Code on the label": barcode or QR code. It says under the choice what each is good for, in the words above. Nothing else on the page changes; the choice is made each time.

### 2. A QR code of the shop's own, not a GS1 code

The QR code on a label is plain text in the shop's own format, read by the shop's own counter. It is not a GS1 QR code, carries no application identifiers and must not be dressed as one; so the standard's rule about a shop's own numbers in 2D codes is not touched.

### 3. What it says

A label that knows nothing but the item says the item's own code as it is: a barcode the item holds, or its SKU. It then reads exactly as a barcode of that item would, and an item without a barcode can be labelled all the same, by its SKU.

A label that knows more says:

```
W1*<item>*Q<quantity>*P<price>*B<batch>*E<expiry>*D<packed on>
```

- `W1`: one of our labels, first format.
- `<item>`: a barcode the item holds, or its SKU.
- `Q`: the quantity in the item's unit, to three decimals at most.
- `P`: the price in rupees for that quantity, with two decimals.
- `B`: the batch number. `E`, `D`: the last day of sale and the day of packing, as YYMMDD.

Each part after the item is optional, at most once, in any order. A star cannot be part of a barcode or a SKU, so no item's own code is ever taken for a label. A part with a letter this format does not know is passed over, so that a later format can add some without breaking the counters in the field. A text that starts as a label and does not hold together is refused ("did not read cleanly"), never looked up as something else.

Capital letters, digits and the star are all in the dense "alphanumeric" way of writing a QR code: `W1*T1*Q0.25*P35.00` is 18 characters and fits the smallest QR code.

### 4. A weighed label by QR code needs nothing set up

By barcode, a weighed label needs the shop's layout of weighed barcodes and a scale code on the item (ADR-021). By QR code it needs neither: the code names the item by its own code and carries the exact weight and the price.

### 5. One reading

`readScan`, the one function that reads a scan (ADR-021), tells a label from every other code, and `GET /catalogue/scan` answers with the item, the quantity, the price the label says, and what that quantity costs at the item's price today (`priceNow`), with the batch and dates as the label names them. The item is looked up by barcode first, then by SKU. A quantity finer than the item is sold in is refused, as for a weight in a barcode. The search box of every screen finds the item a label names.

The price on the label is what the buyer was told, so it is the price answered. Anyone can print a QR code that says another price: the counter must show when the label's price and today's differ, and a person decides (ISS-065, with the counter in M07).

### 6. How it is drawn

The modules are worked out by the product itself (`libs/domain/catalogue/src/lib/barcode/qr.ts`): versions 1 to 6 at error correction level M, in numeric, alphanumeric or byte writing, whichever is densest for the text. Level M restores about 15% of a damaged symbol and is the level most used. Six versions hold up to 255 digits, 154 capitals and digits or 106 bytes: more than a label says.

One module is 0.5 mm: four dots of a printer of 203 dots to the inch, and inside what the GS1 General Specifications give for a QR code at the counter (0.396 to 0.743 mm, target 0.495; a quiet zone of four modules on every side). The smallest QR code is then 14.5 mm a side with its quiet zone and the largest here 24.5 mm. On a label the QR code stands on the left and the words beside it; the name may take two lines there.

## Limits

- **Not tried on a printer or under a scanner**, like the barcodes (ISS-061, WSO-045). Every QR code is read back by a decoder written by other people, in the unit tests and from the labels the browser draws. A decoder repairs small faults, so the format information, the place of every codeword and the scoring of masks are also checked directly, against the standard's table and by hand.
- **The QR standard itself (ISO/IEC 18004) was not read**: it is sold, not published. The encoder is written from the algorithm as it is widely described; its codewords equal the standard's well-known worked example ("01234567"), and its capacities equal the inventor's published table, character for character.
- **A label names a batch only for an item kept by batch** (since WSO-047): the Labels page offers that item's batches at the branch being worked in, those whose stock is not nought, first-expiring first, and proposes the first that is not past its date; the label then says the expiry date and the batch number in words and in the QR code. An item that is not kept by batch but happens to have batches is not offered them, and a label does not carry a packing date yet.
- **Batch and dates are passed on as written**; the scan does not look the batch up in the stock.
- **A QR label of 41 modules a side (the sixth version) does not fit the 50 × 25 mm label**; the page says so and offers the larger label.
- **Scanners in keyboard mode type the text.** With the computer's keyboard set to another language or layout the star and the letters can come out wrong, for QR codes as for barcodes with letters. The counter's scanner set-up (M01, M07) has to settle that.

## Alternatives considered

- **A GS1 QR code with application identifiers or a GS1 Digital Link.** Not allowed for a shop's own numbers, and it would need a licensed number for every item.
- **A web address in the QR code**, so that a buyer's phone opens the item's page. A good use later, when the shop has its online store (M10); the counter would then read the address. Not now: there is no page to open.
- **JSON, or names in full.** Longer, and outside the dense way of writing; the same facts in a third of the modules matter on a label 25 mm high.
- **Always the tagged form, also for an item alone.** Rejected: the bare code reads on any system as the same number a barcode gives, and needs no change at a counter that knows barcodes only.
- **A QR code library.** Rejected as for the bars (ADR-021): the counter needs the same code without the network, and the tests have an independent decoder to check it against.

## Consequences

- `libs/domain/catalogue/src/lib/barcode/qr.ts` and `label-code.ts`, exported through the browser-safe entry point; `readScan` has a new kind of reading, `label`.
- API: `GET /catalogue/scan` answers `how: "label"` with `priceNow`, `batchNo`, `expiryDate` and `packedOn` where the label names them; a label may be up to 200 characters long.
- Web: the choice on the Labels page, a QR component, the label layout with the code beside the words.
- ADR-021's limit "No QR code" is replaced by this record. No change to the database.
- The counter (M07) reads labels with the same function.
