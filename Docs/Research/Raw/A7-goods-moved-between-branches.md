# A7 — Goods moved between two branches of one shop: the delivery challan and the e-way bill

Status: Raw research · Read on 2026-12-30 · For WSO-041 (transfers between branches) · Summarised in `Docs/Research/Research-Verification-Log.md` (RC-081 to RC-083) and `Docs/Research/Compliance-Requirements.md` §1.14

Why this was looked up: a shop can have a second branch (WSO-043), and both are under one GST registration in one State (A6). Before transfers are built the product has to know what paper, if any, goes with goods that move from one branch to the other. Nothing below is legal advice; it is what the official text says, quoted.

## How it was read

A fetch run on 2026-12-30 could not read the section pages of CBIC's tax information portal (its certificate could not be verified by the tool) and found no consolidated Rules on the index page `https://cbic-gst.gov.in/gst-rules.html`. It fetched three consolidated files of the CGST Rules from CBIC's GST site by their known addresses; the tool could not decode them, so their text was taken out here with `pdftotext` and each quotation below was found again in that text word for word, by a script.

| # | File | Address | What it is |
| --- | --- | --- | --- |
| 1 | **CGST Rules, 2017, Part A (Rules), "as amended upto 01st June, 2021"** | `https://cbic-gst.gov.in/pdf/01062021-CGST-Rules-2017-Part-A-Rules.pdf` | **Used**: 167 pages, 1,764,179 bytes, SHA-256 beginning `5c9739664b2a304a`, made on 5 June 2021. Its last amendment listed is Notification No. 27/2021 – Central Tax dated 01.06.2021 |
| 2 | The same Rules, an earlier consolidation | `https://cbic-gst.gov.in/pdf/CGST-Rules-2017-Part-A-Rules.pdf` | Not used: 143 pages, made on 30 October 2018 |
| 3 | The Rules "As on 02.07.2017" | `https://cbic-gst.gov.in/pdf/cgst-rules-01july2017.pdf` | Not used: the first text |

File 1 says of itself (page 1):

> This updated version of the Rules as amended upto 01st June, 2021 has been prepared for convenience and easy reference of the trade and industry and has no legal binding or force.

**Not checked:** whether rule 55 or rule 138 was amended after 1 June 2021, and the thresholds States have set for movements inside the State (for Tamil Nadu see RC-033).

## 1. A delivery challan instead of an invoice

Rule 55(1), pages 64 and 65 of file 1:

> For the purposes of- (a) supply of liquid gas where the quantity at the time of removal from the place of business of the supplier is not known, (b) transportation of goods for job work, (c) transportation of goods for reasons other than by way of supply, or (d) such other supplies as may be notified by the Board, the consigner may issue a delivery challan, serially numbered not exceeding sixteen characters, in one or multiple series, in lieu of invoice at the time of removal of goods for transportation, containing the following details, namely:-
>
> (i) date and number of the delivery challan; (ii) name, address and Goods and Services Tax Identification Number of the consigner, if registered; (iii) name, address and Goods and Services Tax Identification Number or Unique Identity Number of the consignee, if registered; (iv) Harmonised System of Nomenclature code and description of goods; (v) quantity (provisional, where the exact quantity being supplied is not known); (vi) taxable value; (vii) tax rate and tax amount – central tax, State tax, integrated tax, Union territory tax or cess, where the transportation is for supply to the consignee; (viii) place of supply, in case of inter-State movement; and (ix) signature.

Rule 55(2) asks for three copies "in case of supply of goods" (original for the consignee, duplicate for the transporter, triplicate for the consigner).

Rule 55(3), page 65:

> Where goods are being transported on a delivery challan in lieu of invoice, the same shall be declared as specified in rule 138.

## 2. The e-way bill covers movements that are not supplies

Rule 138(1), page 138 (the file's text layer runs "of consignment" together; the words are given here apart):

> Every registered person who causes movement of goods of consignment value exceeding fifty thousand rupees— (i) in relation to a supply; or (ii) for reasons other than supply; or (iii) due to inward supply from an unregistered person, shall, before commencement of such movement, furnish information relating to the said goods as specified in Part A of FORM GST EWB-01, electronically, on the common portal

Explanation 2 to that sub-rule says the consignment value is the value "declared in an invoice, a bill of supply or a delivery challan, as the case may be", with the taxes charged in the document and without the value of exempt goods where the invoice covers both.

## What the product takes from this

| Finding | Consequence for transfers (WSO-041) |
| --- | --- |
| Goods moved "for reasons other than by way of supply" may travel on a delivery challan in place of an invoice (rule 55(1)(c)) | A transfer between two branches is a document of its own, not a sale and not a purchase: it can print a delivery challan |
| The challan has a serial number of at most sixteen characters, in one or more series, and nine stated details | The transfer's number follows the same limits as a bill number, in a series of its own; the print carries the consigner's and the consignee's name, address and GSTIN, HSN and description, quantity and taxable value. Tax rate and amount are for a movement "for supply to the consignee" and place of supply for an inter-State movement: neither applies between two branches of one registration in one State |
| A movement for reasons other than supply needs an e-way bill above the consignment value threshold (rule 138(1)(ii)); goods on a challan are declared under rule 138 (rule 55(3)) | The product does not make the e-way bill: that is done on the government's portal (planned later, `Compliance-Requirements.md` §1.10). It does not yet say when a transfer needs one either: which value counts for a move between branches is not settled (ISS-059) |

## An inference, not a quotation

That a movement between two branches of the **same** registration is a "transportation of goods for reasons other than by way of supply" is this note's reading: both ends are one registered person (A6: a registration is a distinct person, and two places under one registration are not two persons), so nothing is supplied. No provision read here says so in terms. It goes to the chartered accountant with the other questions (`Compliance-Requirements.md` §8), together with: which value a challan between branches should state as "taxable value" (cost, or selling price), and whether a shop that is not registered needs any document at all.

## Not established here

- Amendments to rule 55 or rule 138 after 1 June 2021.
- The e-way bill threshold for movements inside Tamil Nadu beyond what RC-033 records.
- Whether goods carried by the shop's own people between two nearby branches need no e-way bill. Rule 138(14) of the same file lists the cases where none is required (among them goods named in its Annexure, a non-motorised conveyance, and movement within areas a State has notified); which of them fits was not worked out.
