# A8 — A shop's own barcodes, and what a pack label must say

Status: Raw research · Read on 2026-12-30 · For WSO-042 (barcodes and labels) and WSO-044 (pack labels) · Summarised in `Docs/Research/Research-Verification-Log.md` (RC-084 to RC-095), `Docs/Research/Compliance-Requirements.md` §4.2 and §4.3, and `Docs/Research/Hardware-Compatibility.md` §4

Why this was looked up: the product gives a number to an item that has no barcode, reads the barcodes a weighing scale prints, and prints labels. Which numbers a shop may make up, how a weight sits inside a barcode, how large the bars must be, and what the law wants on the label of a pack made up in advance, all have to come from the texts and not from habit. Nothing below is legal advice; it is what the texts say, quoted.

## How it was read

Every file was fetched on 2026-12-30 from the publisher's own site, over a connection whose certificate was checked, and is kept under `Docs/Research/Raw/sources/` (not in git). Text was taken out with `pdftotext -layout`; every quotation below marked **checked** was then compared with that text by a script, word for word (line breaks aside). Two official files are scans without text: what is quoted from them was read from page images and is marked **read from the scan**.

The department's site and the e-Gazette serve a certificate chain that ends in a Let's Encrypt root this machine did not yet know ("Root YR"). The chain was completed with Let's Encrypt's own cross-signed certificate (`root-yr-by-x1.pem`, fetched from letsencrypt.org and verified against ISRG Root X1, which this machine trusts); nothing was fetched with certificate checking switched off.

| # | Document | Address | File kept, SHA-256 beginning |
| --- | --- | --- | --- |
| 1 | GS1 General Specifications Standard, Release 26.0, Ratified, Jan 2026 (579 pages) | `https://ref.gs1.org/standards/genspecs/` | `sources/gs1/gs1-general-specifications-release-26.0-jan-2026.pdf`, `d32eae37039bdce4` |
| 2 | Legal Metrology (Packaged Commodities) Rules, 2011, as notified: G.S.R. 202(E), 7 March 2011 (scan, 83 pages) | Department of Consumer Affairs, `https://consumeraffairs.gov.in/pages/legal-metrology-acts` (the list of the Rules and every amendment) | `sources/lm-pcr/18-2011-rules-as-notified.pdf`, `48cd6acdb5475709` |
| 3 | Amendment Rules, 2015: G.S.R. 385(E), 14 May 2015 (scan) | same list | `sources/lm-pcr/15-2015-1st-amendment.pdf`, `cd660e6831484581` |
| 4 | Amendment Rules, 2017: G.S.R. 629(E), 23 June 2017 | same list | `sources/lm-pcr/17-2017-amendment.pdf`, `eabd56ec42d156f9` |
| 5 | Amendment Rules, 2021: G.S.R. 779(E), 2 November 2021 | same list | `sources/lm-pcr/19-2021-amendment.pdf`, `2c4438340d2455a4` |
| 6 | Notifications moving the start of the Amendment Rules, 2022 (G.S.R. 226(E)): G.S.R. 747(E), 859(E), 60(E), 214(E), 412(E), 640(E), 714(E) | same list | `sources/lm-pcr/20…32-*.pdf` |
| 7 | Amendment Rules, 2023: G.S.R. 722(E), 6 October 2023 | same list | `sources/lm-pcr/33-2023-amendment-oct.pdf`, `c879c63b5b51e349` |
| 8 | Amendment Rules, 2025 (G.S.R. 778(E), 23 October 2025) and Second Amendment Rules, 2025 (G.S.R. 881(E), 2 December 2025) | same list | `sources/lm-pcr/35-…`, `36-…` |
| 9 | Amendment Rules, 2026 (G.S.R. 128(E), 13 February 2026), Second (G.S.R. 312(E), 27 April 2026), Third (G.S.R. 418(E), 29 May 2026) and Fourth (G.S.R. 826(E), 21 September 2026) | same list | `sources/lm-pcr/37-…` to `40-…` |
| 10 | The Rules "as amended upto February 13, 2026", a law firm's consolidation with gazette footnotes (not official) | read on 2026-12-29, see `A2-compliance-payments.md` | `A2-sources/pcr2011.txt` |
| 11 | Food Safety and Standards (Labelling and Display) Regulations, 2020, FSSAI's own consolidated text "Version IX (04.12.2026)" (44 pages) | `https://www.fssai.gov.in/docs/food-law/regulations/Comp_Labelling_Display_Version_IX_04_12_2026.pdf` | `sources/fssai-labelling/labelling-display-consolidated-version-ix-2026-12-04.pdf`, `6de313bd4f2a301c` |

Each gazette notification says in its footnote which one came before it ("was last amended vide number …"). Read backwards from G.S.R. 826(E) of 21 September 2026 the chain is 418(E), 312(E), 128(E), 881(E), 778(E), 722(E), 714(E): no amendment between the consolidation of 13 February 2026 and 21 September 2026 is missing. The department's list showed nothing later on the day it was read.

## 1. Numbers a shop may make up for itself

GS1 General Specifications, section 1.2.2.2.1 — **checked**:

> Restricted Circulation Numbers (RCNs) are identifiers that SHALL NOT be used globally or in open environments. RCNs are only used for special applications in restricted environments, defined by the local GS1 Member Organisation (e.g., restricted within a country, company, or industry).

> Restricted Circulation Numbers (RCNs) SHALL only be encoded in EAN-8, EAN-13, UPC-A, or UPC-E barcodes. RCNs SHALL NOT be encoded using any GS1 Application Identifiers.

> As RCNs cannot be encoded using GS1 Application Identifiers, they are not permitted for use in 2D barcodes.

Table 1-4, "Synopsis of GS1 Prefix ranges" — **checked**:

> 02 Used to issue Restricted Circulation Numbers within a geographic region (MO defined)

> 04 Used to issue Restricted Circulation Numbers within a company (GS1 user company defined)

> 20 – 29 Used to issue Restricted Circulation Numbers within a geographic region (MO defined)

Section 2.1.11.2, "Company internal numbering – RCN-13 GS1 Prefix 04" — **checked**:

> Any company in the world may use this element string for company internal trade item numbering.

> Because any company may use this element string, it does not provide unique identification of a trade item if it leaves the company’s premises.

> The item reference is assigned by the company that uses the element string. Positions N3 to N12 may contain any digit.

Section 2.1.11, on the prefixes 02 and 20 to 29 — **checked**:

> GS1 Member Organisations may assign one or several of the GS1 Prefixes 02, 20 through 29 for the identification of fixed measure trade items with RCN-13s or RCN-12s for use within a given geographic region or for use within a company.

So: a number under 04 is any company's to make up, in ten digits of its own choosing and a check digit, printed as EAN-13. Under 02 and 20 to 29 the national GS1 office decides. **What GS1 India has laid down for 20 to 29 was not found** (its page of prefixes could not be read on 2026-12-29, and nothing new was found on 2026-12-30): `[UNVERIFIED: GS1 India's rules for prefixes 02 and 20 to 29]`.

## 2. A weight or a price inside a barcode

Section 2.1.12.2, "Variable measure trade items scanned at retail POS using RCN" — **checked**:

> GS1 Member Organisations SHOULD assign one or several of the GS1 Prefixes 02, 20 through 29 for the identification of variable measure trade items in their territory. GS1 Member Organisations SHOULD make part of this capacity available to user companies for company internal applications.

> When the price (or weight) of an item is encoded using this element string, a price verifier digit or a measure verifier digit SHOULD be used.

> The item measure may be weight only if local weights and measures regulations permit.

> The barcode reader normally performs the price verifier digit and the measure verifier digit calculation. Failing this, the calculation must take place in the application software.

Table 2-29 gives four recommended layouts after the two digits of the prefix, "exact structure determined by GS1 Member Organisation": five digits of item reference, a verifier and four of price; four, a verifier and five; six and four; five and five; each followed by the check digit. A measure takes the place of the price in the same way.

`[UNVERIFIED: whether Indian weights and measures law says anything on a weight carried in a barcode]`: the sentence above makes it a matter of local law, and no Indian rule on it was found. Label-printing scales that print such barcodes are sold in India (`A4-hardware-integrations.md`).

## 3. Check digits

Section 7.9.1 gives the standard check digit: from the right, the digits are multiplied by 3 and 1 in turn, added up, and the sum is taken from the next multiple of ten. Its worked example (table 7-9) is the number 37610425002123456 with check digit 9.

Section 7.9.2 — **checked**:

> To increase the security of reading a price or weight from a barcode, the check digit for these fields is not only calculated according to the methods described in the previous section, but also according to the procedure described in this section.

The weighted products of the four weighting factors, by digit 0 to 9 (tables 7-10 to 7-13):

| Factor | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2- | 0 | 2 | 4 | 6 | 8 | 9 | 1 | 3 | 5 | 7 |
| 3 | 0 | 3 | 6 | 9 | 2 | 5 | 8 | 1 | 4 | 7 |
| 5+ | 0 | 5 | 1 | 6 | 2 | 7 | 3 | 8 | 4 | 9 |
| 5- | 0 | 5 | 9 | 4 | 8 | 3 | 7 | 2 | 6 | 1 |

A field of four digits (7.9.3) takes the factors 2-, 2-, 3, 5-; the products are added and — **checked**:

> Calculation step 3: Multiply the result of step 2 by the factor 3. The unit's digit of the result is the check digit.

Worked example: 2875 gives 9. A field of five digits (7.9.4) takes 5+, 2-, 5-, 5+, 2-; the sum is taken from the next multiple of ten, and the digit is the one whose 5- product is that result. The text names "Table 7-17" for the look-up, which is the worked example itself; the example settles what is meant: 14685 gives a sum of 33, 40 − 33 = 7, and "weighted product 7 in the figure weighting factor 5- shows number 6 to be the check digit" — **checked**.

## 4. How large the bars are

Table 5-44, "GS1 symbol specification table 1 – Trade items scanned in general retail POS", for EAN-13: the width of one module (X-dimension) is 0.264 mm at least, 0.330 mm as the target and 0.660 mm at most; the symbol is at least 18.28 mm high at the smallest module and 22.85 mm at the target; the quiet zones are 11 modules on the left and 7 on the right. For EAN-8 the same module, 14.58 and 18.23 mm, and 7 modules each side.

The Code 128 patterns (table 5-25: the widths of bars and spaces for the 107 symbol values) were taken out of the same text by a script and are the table in `libs/domain/catalogue/src/lib/barcode/symbol.ts`.

## 5. What the label of a pack made up in advance must say (Legal Metrology)

This is for packs made up without the buyer present; goods weighed in front of the buyer are not "pre-packaged" (Legal Metrology Act, section 2(l), `A2-compliance-payments.md`).

Rule 6(1), as notified in 2011 — **read from the scan**: every package bears "a definite, plain and conspicuous declaration" as to "(a) the name and address of the manufacturer, or where the manufacturer is not the packer, the name and address of the manufacturer and packer"; "(b) The common or generic names of the commodity contained in the package"; "(c) The net quantity, in terms of the standard unit of weight or measure, of the commodity contained in the package or where the commodity is packed or sold by number, the number of the commodity contained in the package".

G.S.R. 779(E) of 2021 — **checked**: in clause (d), month and year of manufacture,

> the words, ―or pre-packed or imported‖ shall be omitted;

and in clause (e), the retail sale price, the words on rounding and the illustrations are replaced by "in Indian currency:". With the words G.S.R. 629(E) of 2017 put in — **checked**:

> shall clearly indicate that it is the maximum retail price inclusive of all taxes

Also from G.S.R. 629(E) — **checked**:

> (da) If a package contains a commodity which may become unfit for human consumption after a period of time, the ‘best before or use by the date, month and year’ shall also be mentioned on the label:

> Explanation III. - In respect of packages containing food articles, the provisions of this clause shall not apply, but the provisions of, and the requirements specified in the Food Safety and Standards Act, 2006 (34 of 2006) and the rules made thereunder shall apply;

> (4A) Nothing in this rule shall preclude a manufacturer or packer or importer to declare the following on the package, in addition to the mandatory declarations- (a) Barcode or GTIN or QR Code;

Rule 6(2), as substituted from 1 January 2016 by G.S.R. 385(E) — **read from the scan**: "Every package shall bear the name, address, telephone number, e-mail address of the person who can be or the office which can be contacted, in case of consumer complaints."

**Unit sale price**, rule 6(11). G.S.R. 779(E) first put it in. The wording now in force is that of the Amendment Rules, 2022 (G.S.R. 226(E), 28 March 2022), whose own text is not on the department's list and **was read only in the consolidation**: the unit sale price "in rupees, rounded off to the nearest two decimal place", "per gram where net quantity is less than one kilogram and per kilogram where net quantity is more than one kilogram", and likewise per centimetre or metre, per millilitre or litre, and "per number or unit"; "declaration of unit sale price is not required for the pre-packaged commodities in which retail sale price is equal to the unit sale price". **When it started is now settled from the gazette**: the start of those Rules was moved seven times, last by G.S.R. 714(E) of 30 September 2023 — **checked**:

> for the figures, letters and words “1st day of October, 2023”, the figures, letters and words “1 st day of January, 2024” shall be substituted.

G.S.R. 722(E) of 6 October 2023 adds — **checked**:

> Provided also that declaration of unit sale price is not required for a combination package or a group package or a multi-piece package, under these rules or under any other law for the time being in force.

**Size of letters**, rule 7, from G.S.R. 629(E) — **checked**:

> (2) The height of any numeral and letter in the declaration required under these rules shall be as per Table-I.

> (3) The width of the letter or numeral shall not be less than one third of its height

Table I gives, by the area of the principal display panel in square centimetres, the smallest height of numerals and letters: up to 50, 1.0 mm; 50 to 100, 1.5 mm; 100 to 500, 2.5 mm; 500 to 2500, 4.0 mm; above 2500, 6.0 mm. The text taken out of the gazette shows the signs as "<" on both sides of each range, where the consolidation prints "≤" at the upper end; and for letters "blown, formed or molded" on a container the gazette text gives 1.5 mm in the first row where the consolidation gives 2.0. That column does not concern a printed label. `[UNVERIFIED: whether "height of any numeral and letter" means lower-case letters as well]`.

Rule 9(4), as notified — **read from the scan**: "The particulars of the declarations required to be specified under this rule on a package shall either be in Hindi in Devnagri script or in English: Provided that nothing contained in this sub-rule shall prevent the use of any other language in addition to Hindi or English language." A pack label in Tamil alone would not do.

Rule 10, "complete address", from G.S.R. 629(E) — **checked**:

> the name of the street, number (if any) assigned to the premises of the manufacturer or packer or importer and the name of the city and State where the business is carried on by the manufacturer or packer or importer and the Postal Index Number [PIN] Code

Rule 13, as notified — **read from the scan**: below one kilogram "the unit of weight shall be the gram", below one litre "the unit of volume shall be the millilitre"; from one kilogram or one litre, kilograms or litres with decimals. G.S.R. 779(E) — **checked**:

> (ii) for items sold by number, the number or unit or piece or pair or set or such other word which represents the quantity in the package shall be mentioned.

Rule 26(a), as notified — **read from the scan**: the Rules do not apply to a package if "the net weight or measure of the commodity is ten gram or ten millilitre or less, if sold by weight or measure". Not for tobacco (2015) and, from 1 February 2026, not for pan masala (G.S.R. 881(E), **checked**).

**Whoever packs registers.** Rule 27(1), as notified — **read from the scan**: "Every individual, firm, Hindu undivided family, society, company or corporation who or which pre-packs or imports any commodity for sale, distribution or delivery shall make an application, accompanied by a fee of rupees five hundred, to the Director or the Controller for the registration of his or its name and complete address", within ninety days of beginning to pre-pack. G.S.R. 418(E) of 29 May 2026 adds — **checked**:

> (5) The registration certificates shall remain valid until cancelled.

and asks the registered firm to update its details every year on an online portal.

**Changed since the consolidation of 13 February 2026.** G.S.R. 312(E) of 27 April 2026 — **checked**:

> (10A) Every e-commerce entity offering for sale any imported product shall, with effect from the 1st day of July, 2027, ensure that the product listing of such imported product contains a searchable and sortable filter specifying the country of origin.

`Compliance-Requirements.md` said 1 July 2026 until today; that was the date of G.S.R. 128(E), which this replaces. G.S.R. 826(E) of 21 September 2026 makes the red or brown and the green dot on soaps, shampoos, tooth paste and other cosmetics something a packer may print, no longer something he must (sub-rule (8) omitted, clause (d) added to sub-rule (4A)).

### Read again for the pack label itself (WSO-044, the same day)

Building the label asked questions the first reading had not: who is named on it, whether a sticker may carry it, how a count and a length are written, and whether a small letter is a letter. The Rules as notified (G.S.R. 202(E), the scan, pages 42 to 47 and 53 to 55 of the gazette) were read again by eye; the scan has no text to search. Where a later amendment or the consolidation is used, it is said.

**A label fixed to the pack.** Rule 6(1) opens — **read from the scan**: "Every package shall bear thereon or on label securely affixed thereto, a definite, plain and conspicuous declaration made in accordance with the provisions of this chapter".

**Who is named.** Clause (a) in full — **read from the scan**: "the name and address of the manufacturer, or where the manufacturer is not the packer, the name and address of the manufacturer and packer and for any imported package the name and address of the importer shall be mentioned". And — **read from the scan**: "Explanation I.- If any name and address of a company is mentioned on the label without any qualifying words 'manufactured by' or 'packed by', it shall be presumed that such name and address shall be that of the manufacturer and the liability shall be determined accordingly". So a shop that packs what another made names both, each with its words.

**The name and the quantity.** Clauses (b) and (c) — **read from the scan**: "The common or generic names of the commodity contained in the package and in case of packages with more than one product, the name and number or quantity of each product shall be mentioned on the package"; "The net quantity, in terms of the standard unit of weight or measure, of the commodity contained in the package or where the commodity is packed or sold by number, the number of the commodity contained in the package shall be mentioned".

**The month and year.** Clause (d) as notified — **read from the scan**: "The month and year in which the commodity is manufactured or pre-packed or imported shall be mentioned in the package", from which G.S.R. 779(E) took the words "or pre-packed or imported" (above): what is declared now is the month of manufacture, which for goods a shop only packs is not the month it packs them. Its provisos send food to the food law and — **read from the scan** — "packages containing cosmetics products" to "the Drugs and Cosmetics Rules, 1945". Proviso (A) to the sub-rule — **read from the scan**: "no declaration as to the month and year in which the commodity is manufactured or pre-packed shall be required to be made on-- (i) any package containing bidi or incense sticks". Explanation I — **read from the scan**: the month and year "may be expressed either in words, or by numerals indicating the month and the year, or by both".

**Stickers.** Rule 6(3) — **read from the scan**: "It shall not be permissible to affix individual stickers on the package for altering or making declaration required under these rules: Provided that for reducing the Maximum Retail Price (MRP), a sticker with the revised lower MRP (inclusive of all taxes) may be affixed and the same shall not cover the MRP declaration made by the manufacturer or the packer, as the case may be, on the label of the package." Rule 6(4) lets stickers carry anything that is not a declaration the Rules ask for. The consolidation to 13 February 2026 shows both unchanged, and none of the amendments read since touches them. Read with the opening of rule 6(1): the pack's label may be fixed on, and a declaration may not be added or changed by a sticker of its own. `[UNVERIFIED: that an adhesive label carrying every declaration is a "label securely affixed" and not an "individual sticker"; no ruling or circular of the department was read]`.

**Letters.** Rule 7(3) as notified — **read from the scan**: "The height of letters in the declaration shall not be less than 1 mm height", "Provided that the width of the letter or numeral shall not be less than one third of its height, except in the case of numeral '1' and letters (i), (I) and (l)". G.S.R. 629(E) of 2017 keeps that exception — **checked**:

> “(3) The width of the letter or numeral shall not be less than one third of its height ,except in the case of numeral “1” and

(the text taken out of the gazette file loses the third letter; the scan of 2011 shows it as the small l). The Rules therefore count small letters as letters. How the height of a small letter is to be measured stays `[UNVERIFIED]`, as above.

**Colour.** Rule 9(1), read in the consolidation: declarations "legible and prominent", and the numerals of the price and the net quantity "in a colour that contrasts conspicuously with the background of the label".

**Units.** Rule 13 — **read from the scan**: below "one metre, the unit of length shall be the centimetre"; from one metre "the unit of length shall be the metre and any fraction of a metre shall be expressed in terms of decimal of sub-multiples of the metre or in terms of centimetre"; a quantity of exactly one kilogram, metre or litre may be said either way; "(4) No number called the dozen, score, gross, great gross or the like shall be specified or indicated on any package"; "(5) Symbol of units:-(i) No system of units other than the International System of Units shall be used in furnishing the net quantity of the package; (ii) For items sold by number the symbol should be N or U." Clause (ii) is the one G.S.R. 779(E) replaced with "the number or unit or piece or pair or set or such other word" (above): a count is now said with a word, not with N.

**Standard pack sizes are gone.** G.S.R. 779(E) — **checked**:

> 4.       In the said rules, rule 5 shall be omitted.

Rule 5 was the one that tied named commodities to the pack sizes of the Second Schedule.

**How the unit sale price was first worded.** G.S.R. 779(E) gave the forms — **checked**:

> (v) ―Rs.__ per number‖;

with "per g", "per kg", "per cm", "per meter", "per ml" and "per litre" beside it; the wording of 2022 that replaced them is the one read only in the consolidation.

**Small packs.** Rule 26(a) as the consolidation has it now: the Rules do not apply where "the net weight or measure of the commodity is ten gram or ten millilitre or less, if sold by weight or measure", with the two provisos that take tobacco and pan masala out of the exemption.

### Read a third time, before the work was committed (WSO-044, the same day)

The label was built and tested when chapter II of the Rules was read once more from rule 2 to rule 18, this time to look for what the label does not do. The text is that of the consolidation to 13 February 2026; pages 48 to 52 of the gazette of 2011 (the scan) were read beside it by eye. None of the gazette files of 2015 to 2026 kept here that have text to search names rule 8; the one of 2015 is a scan, and the consolidation, which notes every change it made, shows none in rule 8.

**The net quantity stands free.** Rule 8(1) — **read from the scan**: "Every declaration required to be made under these rules shall appear on the principal display panel. Provided that the area surrounding the quantity declaration shall be free from printed information. (a) above and below by a space equal to at least the height of the numeral in the declaration, and (b) to the left and right by a space at least twice the height of numeral in the declaration." The label as first built broke this.

**The front of the pack.** Rule 2(h), in the consolidation: the principal display panel is "the total surface area of the package where the information required under these rules are to be given in the following manner, namely— (i) all the information could be grouped together and given at one place; or (ii) the pre-printed information could be grouped together and given in one place and on line information grouped together in other place". One label with everything on it is the first of the two.

**Whose name.** Rule 10(2) — **read from the scan**: "The name of the manufacturer or packer or importer shall be the actual corporate name, or if not incorporated, the name under which the business is conducted by such manufacturer or packer or importer in India."

**What the quantity is.** Rule 11(1) — **read from the scan**: "In declaring the net quantity of the commodity contained in a package, the weight of wrappers and materials other than the commodity shall be excluded." Rule 12(2) — **read from the scan**: "in terms of the unit of - (a) mass, if the commodity is solid, semi-solid, viscous or a mixture of solid and liquid; (b) length, if the commodity is sold by linear measure; (c) area, if the commodity is sold by area measure; (d) volume, if the commodity is liquid or is sold by cubic measure; or (e) number, if the commodity is sold by number", but for the commodities of the Fourth Schedule.

**Large packs.** Rule 3, as substituted in 2017, in the consolidation: the chapter does not apply to "(a) packages of commodities containing quantity of more than 25 kilogram or 25 litre; (b) cement, fertiliser and agricultural farm produce sold in bags above 50 kilogram; and (c) packaged commodities meant for industrial consumers or institutional consumers".

**Goods that must say more than the label prints**, all in the consolidation: the country of origin, rule 6(1)(aa), "The name of the country of origin or manufacture or assembly in case of imported products shall be mentioned on the package"; for goods made abroad and packed here, rule 10(1), "the name and complete address of the packer or the importer in India"; the dimensions, rule 6(1)(f), and rule 14 for "bed-sheets, hemmed fabric materials, dhoties, sarees, napkins, pillow-covers, towels, table cloths or similar other commodities"; the number of usable sheets and their size, rule 16, for foil and paper; the number and size of bags, boxes and cups sold as such, rule 17; and rule 13(6), "where there are number of packages of the same commodity in a pre-package, the number of packages and the quantity of each package".

**No sale above the price on the pack.** Rule 18(2), in the consolidation: no retail dealer "shall make any sale of any commodity in packed form at a price exceeding the retail sale price thereof". Not a matter of the label; kept here for the counter (M07).

## 6. A pack of food needs more (FSSAI)

FSSAI's consolidated Labelling and Display Regulations, Version IX — **checked**:

> “Pre-packaged food” means food, which is placed in a package of any nature, in such a manner that the contents cannot be changed without tampering it and which is ready for sale to the consumer.

> (5) The particulars of declaration required under these Regulations to be specified on the label shall be in English or Hindi in Devnagri script:

Regulation 5 lists what every package carries, among them: the name of the food; — **checked** —

> (2) List of Ingredients: Except for single ingredient foods, a list of ingredients shall be declared on the label in the following manner:-

nutritional information, from which regulation 5(3)(c) exempts among others "Unprocessed products that comprise a single ingredient" and "A herb, a spice or mixtures thereof"; the declaration of vegetarian or non-vegetarian; the name and complete address; — **checked** —

> (a) The FSSAI logo and license number under the Act shall be displayed on the label

> Declaration and manner of declarationof Net quantity, Retail Sale Price and Consumer Care details shall be as provided in Legal Metrology Act, 2009 (1 of 2010) and the Rules made there under.

> A batch number or code number or lot number shall be declared on the label.

and the date marking read for WSO-039 (`A5-food-expiry-dates.md`). Regulation 8 lets a package of not more than 100 square centimetres leave out the list of ingredients, the batch number, the nutritional information, and the licence number and logo, "but these information shall be given on the multi-unit packages" — **checked**.

The same consolidated text says of the Regulations as a whole that "They shall come into force on 1st July, 2027 subject to a minimum transition period of 365 days from the date of notification", citing a direction of 6 January 2026, and marks several amendments "shall come into force on 1st July, 2027". `[UNVERIFIED: what exactly begins on 1 July 2027; the Regulations themselves have applied since 2021–22]`.

## 7. How much a QR code holds, and how large it is (added the same day, for WSO-046)

The owner asked which of barcode and QR code holds more, and decided that the person printing chooses (OD-033).

| # | Document | Address | File kept, SHA-256 beginning |
| --- | --- | --- | --- |
| 12 | "Information capacity and versions of QR Code", with its tables for versions 1 to 10 and 31 to 40, and "Error correction feature": pages of DENSO WAVE, who invented the QR code | `https://www.qrcode.com/en/about/version.html`, `…/about/versionPage/versionPage1_10.html`, `…/versionPage31_40.html`, `…/about/error_correction.html` | `sources/qr/denso-wave-*.html`: `1d2a57d9ab7ce101`, `f45b183a9f216def`, `d8c766b386cbcf05`, `44e25f08579ea5f6` |

DENSO WAVE — **checked**:

> The symbol versions of QR Code range from Version 1 to Version 40.

> Each higher version number comprises 4 additional modules per side.

> Typically, Level M (15%) is most frequently selected.

From its tables, at level M (the tables were taken out of the pages by a script, `sources/qr/capacity-versions-1-10-and-31-40.txt`):

| Version | Modules a side | Digits | Capital letters and digits | Bytes |
| --- | --- | --- | --- | --- |
| 1 | 21 | 34 | 20 | 14 |
| 2 | 25 | 63 | 38 | 26 |
| 3 | 29 | 101 | 61 | 42 |
| 4 | 33 | 149 | 90 | 62 |
| 5 | 37 | 202 | 122 | 84 |
| 6 | 41 | 255 | 154 | 106 |
| 40, at level L, the most there is | 177 | 7,089 | 4,296 | 2,953 |

An EAN-13 holds 13 digits. On a label 50 mm wide with a module of 0.375 mm, Code 128 has room for about 6 letters or 12 digits (our own arithmetic: 125 modules, less the quiet zones and the start, check and stop characters).

GS1 General Specifications, table 5-45 (symbol specification table 1 addendum 1, general retail), for a GS1 QR Code — **checked** against the row "GS1 QR Code (*) 0.396 0.495 0.743": one module 0.396 mm at least, 0.495 mm as the target, 0.743 mm at most, with a quiet zone of "4X on all four sides". The QR code on our labels is not a GS1 code; the sizes are taken as the best guide there is for a counter.

`[UNVERIFIED: the text of ISO/IEC 18004 itself]`: the standard is sold, not published, and was not read. The encoder is written from the algorithm as it is widely described; its codewords equal the standard's well-known worked example ("01234567" in version 1 at level M) and its capacities equal the table above, character for character.

## What follows for the product

| Finding | What the product does |
| --- | --- |
| 04 is any company's own; 02 and 20 to 29 are the national office's to give out | A shop's item numbers start with 04 unless the shop chooses otherwise; no number is ever made under another prefix, 890 included (migration 0014, ADR-021) |
| A weight or price barcode: 02 or 20 to 29, four recommended layouts, a verifier that "SHOULD be used" | The shop chooses the prefix and one of the four layouts to match its scale; the verifier is worked and checked as in section 7.9 |
| The standard leaves "weight only if local regulations permit" open | Recorded as unverified; the shop chooses whether its barcodes carry the weight or the price |
| A number of the shop's own may be printed as EAN-13 and not in a 2D code with application identifiers | Labels carry EAN-13 (Code 128 for a barcode that is not a number). Since WSO-046 a label may carry a QR code instead, in the shop's own format and not as a GS1 code (ADR-022) |
| A QR code holds many times what a barcode holds, and needs a scanner that reads them | The person printing chooses barcode or QR code (OD-033). A QR code says the item, and on a weighed label the weight and the price; one module is 0.5 mm |
| One module of 0.264 mm at least; bars 18 mm high and more | One module is 0.375 mm on every label. The bars are 8 or 15 mm high: lower than the standard asks, as small labels are. To be tried on two scanners (WSO-045) |
| A pack made up in advance carries declarations, in English or Hindi, in letters of a least height, and its packer registers | Built in WSO-044 (ADR-023): a pack label with the declarations, whole or not printed, in English capitals a tenth higher than the least height for the size of the pack, with the item's Tamil name beside; the shop says once who packs and where a buyer can complain. The page tells a shop that packs in advance that it registers as a packer |
| A pack of food carries FSSAI's items as well | Not built: the pack label of WSO-044 says on the screen that it is not enough for food. Needs the owner's word on how far the product goes (OD-032) |
