# ADR-023 — A pack label says what the Packaged Commodities Rules ask, whole, in English capitals of the least height; it is not a food label

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm · Task: WSO-044 · Acceptance: AC-INV-009, AC-INV-018

## Context

A shop that makes up packs in advance and sells them as they are (100 g of camphor, 1 kg of detergent powder) sells "pre-packaged commodities". The Legal Metrology (Packaged Commodities) Rules, 2011 say what every such pack declares, in which language and in letters of what height. The item label and the weighed label of WSO-042 carry none of that; they said so on the screen and pointed at this task.

What the Rules say was read in the gazette, and again for this decision where the first reading had not gone far enough (`Docs/Research/Raw/A8-shop-barcodes-and-pack-labels.md` §5; RC-089 to RC-091, RC-096 to RC-099). What matters here:

| Rule | What it asks |
| --- | --- |
| 6(1) | Every package bears "thereon or on label securely affixed thereto, a definite, plain and conspicuous declaration" of: (a) the name and address of the manufacturer, "or where the manufacturer is not the packer, the name and address of the manufacturer and packer"; (b) the common or generic name; (c) the net quantity; (d) the month and year of manufacture (the words "or pre-packed or imported" were taken out in 2021); (da) best before or use by, for what may become unfit for human consumption; (e) the retail sale price, which "shall clearly indicate that it is the maximum retail price inclusive of all taxes" |
| 6(1)(aa), 6(1)(f) | The country of origin of imported products; the dimensions, "Where the sizes of the commodity contained in the package are relevant" |
| 6(1), Explanation I | A name and address "without any qualifying words 'manufactured by' or 'packed by'" is presumed to be the manufacturer's |
| 6(2) | "the name, address, telephone number, e-mail address of the person who can be or the office which can be contacted, in case of consumer complaints" |
| 6(3) | "It shall not be permissible to affix individual stickers on the package for altering or making declaration required under these rules", but for a lower MRP that does not cover the first |
| 6(11) | The unit sale price, per gram below one kilogram and per kilogram above it, likewise for volume, length and number; not needed where it equals the price of the pack |
| 7(2), 7(3), table I | "The height of any numeral and letter in the declaration" by the area of the principal display panel: 1.0, 1.5, 2.5, 4.0 and 6.0 mm; the width not less than a third of the height, "except in the case of numeral '1' and letters (i), (I) and (l)" |
| 8(1) | Every declaration "on the principal display panel", and "the area surrounding the quantity declaration shall be free from printed information. (a) above and below by a space equal to at least the height of the numeral in the declaration, and (b) to the left and right by a space at least twice the height of numeral in the declaration" |
| 9(4) | Declarations "either in Hindi in Devnagri script or in English"; another language may be added |
| 10 | The complete address: street, number, city, State and PIN code; the name is "the actual corporate name, or if not incorporated, the name under which the business is conducted" |
| 11(1), 12(2) | The net quantity leaves out the wrapper; by mass if solid, semi-solid or viscous, by volume if liquid, by number if sold by number |
| 3, 26 | Not for more than 25 kg or 25 litres (cement, fertiliser and farm produce: bags above 50 kg), nor for 10 g or 10 ml or less but for tobacco and pan masala |
| 13 | Grams, millilitres and centimetres below one kilogram, litre and metre, and kilograms, litres and metres with decimals from there; no "dozen"; units of the International System; for what is sold by number "the number or unit or piece or pair or set or such other word" |

A pack of food comes under FSSAI's Labelling and Display Regulations as well, which ask for more (RC-093). How far the product goes for food is the owner's to say (OD-032, pending).

## Decision

### 1. One page, one whole label

`/app/labels/pack` prints the label of one pack: the name, the net quantity, the MRP, the unit sale price where the rule asks for it, the month and year of manufacture, a best-before date if one is given, the maker if one is given, the packer, and the consumer care details. All on one label, because rule 6(3) bars a declaration made or changed by a sticker of its own; the page says so and never prints a part.

The label goes on the front of the pack, the side the buyer sees: rule 8 wants every declaration on the principal display panel, and rule 2(h) lets "all the information" be "given at one place". The page says so.

The rules are pure functions in `libs/domain/catalogue/src/lib/pack-label.ts`; the page asks for what they need and draws what they return. Nothing about the label is stored: it is drawn from what is typed, and printed by the browser as the other labels are (ADR-021 §7).

### 2. Refused while anything is missing

`packLabelProblems` names what is missing or cannot be true: no name, a name with no English in it, no quantity, a number that is not whole, no MRP or one finer than a paisa, no month of manufacture, a month later than this one, a best-before date already past, a maker with no English in it, declarations of the shop not yet made. While it names anything, `packLabelText` returns nothing: no label is drawn, and the print button is off. That is AC-INV-009's "refuses to print a template missing a mandatory field".

Nothing is filled in on the person's behalf that the person must vouch for. The month of manufacture starts empty for every item, because the month goods were made is not the month the label is printed. The price is proposed (the item's MRP, or its price) and can be typed over; a typed price is kept.

### 3. What the shop says once

The packer's name and complete address and the consumer care name, address, telephone number and e-mail address are one setting of the shop, `labels.pack_declarations`, in the effective-dated settings the product already has (`core.setting`): no new table and no migration. Only the owner sets it (`core.setting.manage`); anyone in the shop reads it, since a label is drawn with it. The API refuses it unless it is whole: every part there, in English, each address with a six-digit PIN code (625001 or 625 001), a telephone number of ten digits at least, so that a landline has its STD code, and an e-mail address that looks like one. What is stored is what was checked: the settings registry can now tidy a value with parts, and whatever else is sent beside it is dropped.

The form proposes the shop's trade name and the address of the branch being worked in. The State is not held anywhere as a word (a branch holds its GST State code), so it is typed.

### 4. In English, in capitals

Every word of a declaration is printed in capitals. Rule 7 gives a height for "any numeral and letter", and names the small letters i and l among its exceptions on width, so a small letter is a letter under the rule; a small letter is lower than a capital of the same print, and how its height would be measured is not something we could read anywhere `[UNVERIFIED]`. In capitals the question does not arise.

The symbols of units stay as the International System writes them (g, kg, ml, L, cm, m), as rule 13(5) asks. They are the only small letters on the label, and are drawn larger so that the lowest of them, such as the m of ml, is as high as the capital beside it.

A name, a maker's or packer's name or an address with no English letter in it is refused. The Rules allow Hindi as well; the label does not print Hindi as a declaration, because the letters whose height is measured are the English capitals. Tamil or Hindi may stand beside the English, and the item's Tamil name is printed under the English one.

### 5. Letters of the least height, a tenth over

The person says how large the front of the pack is, in the five bands of table I. The label's letters follow: `--pack-h` is the least height, the font size is 1.572 times it, and `font-size-adjust: cap-height 0.7` makes a capital 0.7 of the font size in whichever font draws it, so a capital and a numeral are 1.1 times the height asked for. The tenth is there because a printer of 203 dots to the inch draws a letter of 8.8 dots as eight or nine, and eight dots are one millimetre.

This is measured, not assumed: a browser scenario draws every capital, every numeral and every unit letter in each of the five sizes, photographs them at thirty dots to the millimetre and measures the ink. Measured on 2026-12-30: capitals and numerals 1.091 mm and more where 1.0 is asked, 1.654 for 1.5, 2.745 for 2.5, 4.399 for 4.0 and 6.615 for 6.0; the lowest unit letter 1.124 mm where 1.0 is asked (`Docs/Project/TEST_LOG.md`).

### 6. The net quantity stands free

Rule 8(1) keeps print away from the quantity. The line of the net quantity has a margin of 1.25 times the least height above and below and 2.5 times to the left and right, on the label itself: whatever the pack beside the label is printed with, the space is there. A numeral is 1.1 times the least height, so the margin alone is more than the rule asks.

This too is measured in the ink. A scenario photographs the label twice, once with only the net quantity showing and once with only the rest, and measures from the one to the other on all four sizes. On 2026-12-30: above and below 1.33 to 1.90 times the height of the numerals, where 1 is asked; to the left 2.66 times or more and to the right 5.09 or more, where 2 is asked.

The first version of the label did not do this. It set the net quantity between two other lines like any other, all its tests were green, and it was found by reading rule 8 on the last look before the work was committed.

### 7. A label holds what it holds

Larger letters need a larger label. Four sizes are offered: 50 × 38, 75 × 50, 100 × 75 and 100 × 150 mm. After each drawing the page looks at the label as drawn; if the declarations run past its edge it says so, shows the label, and does not print it. For a pack whose front is above 2500 cm² the letters are 6 mm, and no label of these sizes holds the declarations: on the largest one the page says that the declarations are better printed on the pack itself, and does not send anyone to look for a larger label. Such a pack is a sack, with printing of its own.

### 8. A code on the label tells the counter the truth, or is not printed

Rule 6(4A) lets a packer add a barcode or a QR code. The person printing chooses none, the item's own barcode, or a QR code in the format of ADR-022.

What a scan stands for is a bill and a stock movement, so the page asks how much of the item one pack is, in the unit the item is sold in, and shows in words what a scan of the label will say.

- **It is proposed where it follows from the net quantity**: 100 g of an item sold by the kilogram is 0.1; an item sold by the piece whose pack is said by weight is itself the pack, so 1; a packet, a box or a bag is 1; six pieces of an item sold by the piece are 6.
- **It is asked, and never guessed, where it does not follow**: grams of an item sold by the litre, two pairs of an item sold by the piece, a quantity finer than the item is sold in. Until it is said, no label with a code is printed.
- **It can be typed over**: a carton of six that the shop sells as one item is 1. When the net quantity is changed afterwards, what was typed is asked again.
- **A barcode is the item's own number, and the counter takes one of the item for it** (`GET /catalogue/scan`, ADR-021). So it is refused on a pack that is not exactly one of the item: on 250 g of an item sold by the kilogram it would bill a kilogram. The page says so and points to the QR code, which carries the quantity and the price.

The first version printed the item's barcode on any pack, and a QR code without a quantity where the units did not match, which the counter would have read as one. Both would have been wrong bills. Found on the same last look.

### 9. What the page says before anything is asked

- This label is not enough for a pack of food, and that cosmetics and medicines have rules of their own.
- The label carries every declaration together and is fixed firmly on the front of the pack.
- Whoever packs in advance registers as a packer within ninety days (rule 27).
- Goods weighed in front of the buyer need no pack label, nor a pack of 10 g or 10 ml or less, tobacco and pan masala excepted (rule 26), nor one above 25 kg or 25 litres (rule 3).
- Some goods must say more than this page prints: goods made outside India, goods whose size matters, and a pack of several packs.

## Limits

- **Not a food label.** The FSSAI logo and licence number, the vegetarian mark, ingredients, nutrition and a batch number are not printed. The page cannot tell food from other goods; it says what it does not print on every visit. Waits for OD-032.
- **Whether an adhesive label counts.** Rule 6(1) allows a "label securely affixed"; rule 6(3) bars "individual stickers" for making a declaration. We read the two together as: the pack's one label may be stuck on, a second sticker may not add to it. That reading is ours `[UNVERIFIED: no ruling or departmental circular read]`. It goes to the list for the owner's adviser.
- **Small letters.** How the height of a small letter is measured under rule 7 is not verified; the label avoids the question (§4) and does not answer it.
- **Unit sale price.** The wording in force (G.S.R. 226(E) of 2022) was read only in a consolidation that is not official; the notification of 2021 that first put the rule in was read in the gazette (RC-090).
- **Goods that must say more.** The country of origin and the importer of imported goods (rules 6(1)(a) and (aa)), the dimensions or the number of sheets of goods whose size matters (6(1)(f), 14 to 17), and the number and content of the packs inside a pack (13(6)) are not printed. The page names these goods; it cannot recognise them.
- **A unit sale price under half a paisa** is printed as ₹0.00, which is what the rounding of rule 6(11) gives. It happens below ₹5 a kilogram in packs under one kilogram.
- **Exemptions are not built.** A pack of incense sticks needs no month of manufacture (rule 6(1), proviso (A)); the page asks for one all the same. A combination or multi-piece package needs no unit sale price; the page prints one for anything counted above one.
- **The maker is typed each time.** It is not remembered for the item.
- **Only the name is in Tamil.** The captions of the declarations are in English alone.
- **Not tried on a printer.** As with every label so far (ISS-061, WSO-045): the heights are measured in a browser, and the page sizes read from the PDF the browser makes.
- **Letters need a browser that knows `font-size-adjust` with a metric** (Chrome and Edge 127, Firefox 92, Safari 17, by MDN's compatibility data read on 2026-12-30: RC-098). An older one draws the page's fonts as they are; Inter, the font of the application, has capitals of 0.727 of its size and so stays above the height asked for. A fallback font with lower capitals than 0.64 of its size would not, in such a browser.

## Alternatives considered

- **Declarations in ordinary mixed case, sized by the small letters.** Safe under the strict reading and easier to read, but 40% more height for every line; the 2.5 mm band would no longer fit a 100 × 75 mm label. Rejected for now; capitals give the same safety in less room.
- **Sizing by font size alone, with a margin for the font.** Holds for one font only. `font-size-adjust` holds for whichever font the browser ends up with, and the scenario measures it.
- **Printing the item's barcode on any pack, with a warning.** A warning is read once; the label is scanned hundreds of times by someone else. Refused instead.
- **Working out how much one pack is and not showing it.** Right most of the time, and silent when it is not: a carton of six sold as one item cannot be told from six loose ones. It is shown and can be typed over.
- **Storing the declarations with the branch.** A shop with two branches may pack at one of them; a setting per shop is the simpler first step and can become one per branch (the settings table already has a scope). Rejected for now.
- **Refusing a pack label for an item whose HSN chapter is food.** Many shops hold no HSN on their items, chapters 1 to 24 are not all food, and a refusal that depends on a field often empty teaches nothing. The page says what it is not, always.
- **Printing the FSSAI licence number where the branch holds one.** Would make an incomplete food label look like a food label. Left to OD-032.

## Consequences

- A shop can print a pack label that carries the Legal Metrology declarations, and is told plainly where that is not enough.
- A code on a pack label means the same to the counter as the label says to the buyer.
- One more setting key; no migration; nothing new in the database.
- The label sizes 75 × 50, 100 × 75 and 100 × 150 mm exist as page sizes for every kind of label, though only the pack label offers them.
- The reading of the Rules is now code: when the Rules change (they changed four times in 2026) `pack-label.ts`, its tests and this record change together.
