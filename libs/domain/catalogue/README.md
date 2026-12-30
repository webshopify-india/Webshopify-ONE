# catalogue

What the shop sells: units, tax classes, categories, products with their
variants and barcodes, the import of a catalogue file, and the shop's own
barcodes (Database-Design §catalog; WSO-025, WSO-042; ADR-021).

- `src/lib/db/schema.ts`: the tables (migrations 0005, 0014), among them
  `barcode_scheme`, one row a shop: the prefix of the numbers it gives its items
  and the layout of its barcodes that carry a weight or a price.
- `src/lib/csv.ts`, `src/lib/import.ts`: reading and checking an import file,
  as pure functions; `src/import.ts` is their browser-safe entry point.
- `src/lib/barcode/`: barcodes as pure functions, with `src/barcode.ts` as
  their browser-safe entry point (`@webshopify-one/catalogue/barcode`), so that
  the API, the admin and later the counter read and draw a barcode the same way:
  - `check-digit.ts`: the GS1 check digit, and the verifier digit of a price or
    weight field of four or five digits (GS1 General Specifications 7.9).
  - `scheme.ts`: which prefixes a shop may use, the number an item is given,
    the barcode for some weight or price of an item, what a scanned code is, and
    what a weighed barcode means for an item in quantity and price.
  - `symbol.ts`: the bars of EAN-13, EAN-8 and Code 128, with the quiet zones a
    scanner needs. The Code 128 patterns are table 5-25 of the standard.
  - `qr.ts`: a QR code as modules, versions 1 to 6 at error correction level M,
    in numeric, alphanumeric or byte writing (ADR-022).
  - `label-code.ts`: what the QR code of one of the shop's labels says
    (`W1*item*Q…*P…`), written and read.
- `src/lib/pack-label.ts`: what the label of a pack made up in advance must
  say under the Packaged Commodities Rules (ADR-023): how a net quantity and a
  unit sale price are worded, what a shop declares once, what is missing on a
  label, and its words in capitals. The reading of the Rules is in
  `Docs/Research/Raw/A8-shop-barcodes-and-pack-labels.md`, section 5.

Run `nx test catalogue` for the unit tests. The bars are checked by handing a
picture of each symbol to a decoder written by other people (`zxing-wasm`, a
development dependency): a wrong pattern shows as a symbol that reads as
something else. A decoder repairs small faults, so the QR code's format
information, the place of its codewords and the scoring of its masks are also
tested directly, against the standard's tables and by hand.
