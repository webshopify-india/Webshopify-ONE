# A6 — One GST registration, one State: what the CGST Act says about a business with several places

Status: Raw research · Read on 2026-12-30 · For WSO-043 (branches) · Summarised in `Docs/Research/Research-Verification-Log.md` (RC-078 to RC-080) and `Docs/Research/Compliance-Requirements.md` §1.13

Why this was looked up: a shop can now add branches. The product has to know whether a branch in another State can sit under the same shop and the same GSTIN, or has to be a business of its own. Nothing below is legal advice; it is what the official text says, quoted.

## How it was read

A fetch run on 2026-12-30 tried the official sources in turn. Only one gave the text:

| # | Source | Address | Result |
| --- | --- | --- | --- |
| 1 | CBIC tax information portal, section 25 and section 22 pages | `https://taxinformation.cbic.gov.in/content/html/tax_repository/gst/acts/2017_CGST_act/active/chapter6/section25_v1.00.html` (and `section22_v1.00.html`) | Not read: the site's certificate could not be verified by the fetching tool |
| 2 | CBIC GST site, list of Acts | `https://cbic-gst.gov.in/gst-acts.html` | Opened (page says "Last Updated: 21 September 2026"); its link to the Act as a web page answers 404 |
| 3 | India Code entry for the Act | `https://www.indiacode.nic.in/handle/123456789/15689` | Not read: redirects to the home page of `indiacode.gov.in` |
| 4 | **CBIC consolidated text of the CGST Act, "As on 30.09.2020"** | `https://cbic-gst.gov.in/pdf/CGST-Act-Updated-30092020.pdf` | **Read**: 235 pages, 1,846,889 bytes, SHA-256 beginning `4db47a4ed2af6e61`, made on 30 September 2020. Text taken out with `pdftotext`; each quotation below was then found again in that text word for word, by a script |

What this source is, in its own words (page 1):

> Note: This updated version of the Central Goods and Services Tax Act, 2017 as amended upto 30th September, 2020 has been prepared for convenience and easy reference of the trade and industry and has no legal binding or force. The Acts as published in the official Gazette of the Government of India only have the force of law.

So the quotations are the Act as CBIC consolidated it on 30 September 2020. **Not checked:** whether section 22 or section 25 was amended after that date. Sources 1 and 3 would say; neither could be read by the tool on the day.

## 1. Where a supplier has to register

Section 22(1), page 49 of the file:

> Every supplier shall be liable to be registered under this Act in the State or Union territory, other than special category States, from where he makes a taxable supply of goods or services or both, if his aggregate turnover in a financial year exceeds twenty lakh rupees

Section 25(1), page 52:

> Every person who is liable to be registered under section 22 or section 24 shall apply for registration in every such State or Union territory in which he is so liable within thirty days from the date on which he becomes liable to registration, in such manner and subject to such conditions as may be prescribed

Read together: registration is by State. A person who supplies from two States applies in both.

(The amount in section 22(1) is quoted as it stands in this text. The thresholds in force, including the higher one for suppliers of goods under Notification 10/2019, are recorded separately: `Compliance-Requirements.md` §1.12, RC-035. This note is about where a person registers, not from what turnover.)

## 2. One registration in a State, with one exception

Section 25(2), page 53:

> A person seeking registration under this Act shall be granted a single registration in a State or Union territory

Its proviso, as substituted with effect from 1 February 2019 (footnote 47 of the file):

> Provided that a person having multiple places of business in a State or Union territory may be granted a separate registration for each such place of business, subject to such conditions as may be prescribed.

So the ordinary case of a shop with two outlets in one State is one registration covering both. A business may instead ask for a registration per place; that is its choice, not a duty.

## 3. More than one registration means more than one person

Section 25(4), page 53:

> A person who has obtained or is required to obtain more than one registration, whether in one State or Union territory or more than one State or Union territory shall, in respect of each such registration, be treated as distinct persons for the purposes of this Act.

Section 25(5), page 53:

> Where a person who has obtained or is required to obtain registration in a State or Union territory in respect of an establishment, has an establishment in another State or Union territory, then such establishments shall be treated as establishments of distinct persons for the purposes of this Act.

## What the product takes from this

| Finding | Consequence in the product (ADR-019) |
| --- | --- |
| A registration is for one State (s.22(1), s.25(1)) | An organisation holds one GSTIN and one State. A branch added to it is in that State: the State is not asked for and cannot be given |
| An establishment in another State is the establishment of a distinct person (s.25(5)) | A place in another State is another organisation in the product, with its own GSTIN, its own bill series and its own records. One person may belong to several organisations and switch between them |
| A business with a separate registration for a second place in the same State is likewise two distinct persons (s.25(2) proviso, s.25(4)) | Not modelled as a branch either: such a place is another organisation. A branch has no GSTIN of its own |
| Branches of one registration in one State are one person | Goods moved between two branches of a shop do not leave the registered person. What document has to travel with them is not part of this note; it was looked up separately the same day (`A7-goods-moved-between-branches.md`) |

## Not established here

- Whether section 22 or 25 changed after 30 September 2020 (see above).
- The rule for a shop that is **not** registered and has places in two States. The product applies the same rule (a branch is in the shop's State) because it keeps one State per organisation; that is a product rule, not a statement of law.
- Anything about e-way bills or delivery challans for goods moved between branches: see A7.
