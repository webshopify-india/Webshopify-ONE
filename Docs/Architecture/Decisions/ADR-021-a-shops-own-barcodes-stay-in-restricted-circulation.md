# ADR-021 — A shop's own barcodes stay in restricted circulation: item numbers under 04, weights and prices under a prefix and layout the shop chooses

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

WSO-042 builds barcodes and labels (F-INV-004, F-INV-010, REQ-RET-030, REQ-RET-064, AC-INV-003: "The in-store barcode scheme is configurable (prefix, item reference length, weight or price mode, check digit); generated codes scan correctly on two scanner models; no `890` prefix can be generated without a GS1 licence flag").

A maligai shop sells much that comes without a barcode: loose goods, local products, what it packs itself. Until now such an item could only be found by typing its name. A departmental store weighs vegetables, dal or sweets on a scale that prints a label whose barcode carries the weight or the price; the counter has to know what such a barcode means.

What the standard says was read first, from GS1's own text (`Docs/Research/Raw/A8-shop-barcodes-and-pack-labels.md`, RC-084 to RC-088): numbers a shop makes up are "restricted circulation numbers"; they are printed as EAN-13; under the prefix 04 any company numbers its own items; the prefixes 02 and 20 to 29 are the national GS1 office's to give out, for items of fixed measure and for goods sold by weight; four layouts are recommended for a weight or a price inside the number, with a verifier digit that "SHOULD be used". What GS1 India has laid down for 02 and 20 to 29 was not found.

The same reading showed what the label of a pack made up in advance must say by law, and that a pack of food needs FSSAI's items as well (RC-089 to RC-093). That is a label of another kind, with legal weight of its own.

## Decision

### 1. An item without a barcode is given the shop's next number, under 04

The number is the two digits of the prefix, a running number of ten digits and the GS1 check digit: thirteen digits, printed as EAN-13. The first is `0400000000015`. The run is kept per shop in `catalogue.barcode_scheme` and one number is taken at a time (the scheme's row is held); a number someone typed in by hand where the run has got to is stepped over. The number is stored whole on the item as one of its barcodes, so it keeps working whatever the shop changes later.

The prefix is 04 unless the shop chooses 02 or one of 20 to 29. 04 is the default because the standard gives it to any company without asking anyone; the others depend on rules of GS1 India that could not be read.

Only an item that has no barcode gets one. An item that came with the maker's barcode keeps it.

### 2. No number is ever made under a prefix that belongs to someone

The scheme takes 04, 02 and 20 to 29 for item numbers, and 02 and 20 to 29 for weighed barcodes, and nothing else: not India's 890, not any other. The API refuses it, the pure function that makes a number refuses it, and the database refuses it whoever writes it (four checks on `catalogue.barcode_scheme`, baseline SB-42).

AC-INV-003 speaks of a "GS1 licence flag" that would allow 890. That is not built: a shop that holds a GS1 licence types its numbers on its items as it does today, and the product checks their check digit. Making numbers from a shop's own GS1 company prefix can be added when a shop asks for it; it needs the prefix and the capacity GS1 India gave that shop.

### 3. Goods sold by weight get a scale code, and the shop says what its weighed barcodes look like

A barcode that carries a weight or a price is: the prefix, the item's **scale code**, a verifier digit if the layout has one, the value, the check digit. The scale code is a number of up to six digits kept on the item (`catalogue.variant.scale_code`, one item a code in the shop); a label-printing scale calls it the PLU. Only an item whose unit takes decimals has one.

The shop chooses, once:

- the prefix: 02 or 20 to 29, and not the prefix of its item numbers, or none while it has no such barcodes;
- one of the four layouts the standard recommends: five digits of scale code, verifier, four of value; four, verifier, five; six and four; five and five;
- whether the value is the weight (in the item's unit, with up to three decimals) or the price in rupees (up to two).

A shop with a label-printing scale chooses what the scale prints. A shop without one prints such labels from the product, and any layout will do. Nothing is on by default: no prefix is set until the shop sets one.

The verifier digit is worked and checked as section 7.9 of the standard gives it. A barcode whose verifier does not agree is refused ("did not read cleanly"), never looked up as something else.

### 4. One place says what a scanned code stands for

`GET /catalogue/scan?code=` answers with the item, the quantity and the price. In this order: a barcode an item holds (the maker's, or the shop's own number); one of the shop's weighed barcodes, by scale code; the item's SKU. A weight is taken as it stands and priced at the item's price; a price is taken as it stands and the quantity is what that money buys at the item's price. A weight finer than the item's unit keeps is refused, not rounded.

The rules are pure functions in the catalogue library (`@webshopify-one/catalogue/barcode`), used by the API and by the admin, and to be used by the counter when it works without the network (M07): one reading of a barcode everywhere. The search box of every screen finds the item a weighed barcode was printed for.

### 5. Labels are printed by the browser, in millimetres

The Labels page prints two kinds:

- an **item label**: name in Tamil, English or both, price, MRP where the item has one, and the barcode;
- a **weighed label** for goods weighed in front of the buyer: name, the weight at its rate, the price, and a barcode that carries the weight or the price as the shop's scheme says.

A label is drawn in millimetres and printed by the browser on a label printer through its driver, each label a page of its own size. Two sizes: 50 × 25 mm and 50 × 38 mm.

The bars are drawn by the product itself from the tables of the standard (EAN-13, EAN-8, and Code 128 for a barcode that is not a number with a good check digit); no library draws them. One module is 0.375 mm: three dots of a printer of 203 dots to the inch, and inside what the standard allows at the counter (0.264 to 0.660 mm). An EAN-13 with its quiet zones is then 42.4 mm wide, which is why no narrower label is offered. The quiet zones are part of the drawing.

### 6. What is not a label of this kind

The weighed label is not the label of a pack made up in advance. Such a pack carries declarations by law (packer's name and address, net quantity, month and year, maximum retail price, unit sale price, consumer care), in English or Hindi, in letters of a least height, and its packer registers; a pack of food carries FSSAI's items as well. The screen says so where the weighed label is chosen. The pack label is a task of its own (WSO-044) and needs the owner's word on how far the product goes (OD-032).

## Limits

- **Not tried on a printer or a scanner.** Every barcode on a label is read back in the tests by a decoder written by other people, from a picture of the label at eight dots to the millimetre. That is not paper under a scanner. The scan on two scanner models that AC-INV-003 and the M06 exit ask for waits for the hardware of the M01 benchmark (WSO-045).
- **The bars are lower than the standard asks.** The standard wants 18.28 mm at the smallest module and more as the module grows. On these labels they are 8 mm and 15 mm. Small labels in shops are like this; whether both scanner models read them is part of WSO-045.
- **Through the printer's driver, not in the printer's own language.** How sharp the bars come out depends on the driver. Printing in ZPL or TSPL, where the printer draws the bars itself, is WSO-045.
- **No QR code** when this was written. The standard does not allow a restricted circulation number in a 2D code with application identifiers; a 2D code of the shop's own is a format of our making that the counter must then read for good. The owner decided the same day that labels offer the choice (OD-033); the format is ADR-022.
- **No label designer.** Two fixed layouts with three choices (size, language of the name, kind). AC-INV-009's designer belongs to the pack label.
- **No 38 mm wide label.** An EAN-13 does not fit on it at a module of whole printer dots that the standard allows.
- **Scale codes are typed one item at a time**, or given as the next free one. They are not in the import file.
- **Changing the layout** makes weighed labels printed before unreadable. The screen says so; such labels live for a day.
- **A price barcode gives a quantity worked back from the price**, which can differ in the last decimal from what the scale showed.

## Alternatives considered

- **Item numbers under 20 to 29 by default**, as many shops do. Rejected as the default: whether GS1 India leaves them to shops could not be read, and 04 is given to every company by the standard itself. The shop can still choose them.
- **Code 128 for in-store numbers.** Rejected: the standard prints restricted circulation numbers as EAN/UPC, every counter scanner reads EAN-13 as it comes out of the box, and a number of thirteen digits is shorter in bars than the same in Code 128.
- **The scale code as a row in `catalogue.barcode`.** Rejected: it is not a barcode but a part of one, it would share the uniqueness of whole barcodes, and a five-digit code could collide with a short barcode typed by hand.
- **A barcode library.** Rejected: EAN and Code 128 are small tables, the product needs them at the counter without the network as well, and the one dependency added is the decoder the tests use (`zxing-wasm`, development only).
- **Labels made on the server as PDF.** Rejected for now: the browser prints in millimetres already, and the printer languages that would justify a server-side or device-side path come with the hardware.
- **The pack label in this task.** Rejected: what it must say is law, a pack of food needs more than the Legal Metrology rules ask, and a label that looks complete and is not would mislead the shop.

## Consequences

- `infra/db/migrations/0014_barcode_scheme.sql`: `catalogue.barcode_scheme` (one row a shop, fenced by shop, changed and never deleted) and `catalogue.variant.scale_code` with its unique index.
- `libs/domain/catalogue/src/lib/barcode/`: check digits, the scheme, weighed barcodes and the bars, with a browser-safe entry point.
- API: `GET` and `PUT /catalogue/barcode-scheme`, `POST /catalogue/products/:id/barcode`, `PUT /catalogue/products/:id/scale-code`, `GET /catalogue/scan`. Changing the scheme and giving numbers need `catalogue.product.manage`; reading the scheme and scanning are open to every member and counter.
- Web: the Labels page, a barcode component, a link from each product to its label.
- Security baseline SB-42; `catalogue.barcode_scheme` joins the tables that are never deleted (SB-04).
- New tasks: WSO-044 (pack labels), WSO-045 (label printers and the scan on two scanners, blocked on hardware). New owner decision OD-032.
- The counter (M07) reads barcodes with the same functions; nothing about them is decided twice.
