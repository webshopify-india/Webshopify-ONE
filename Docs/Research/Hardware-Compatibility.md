# Hardware Compatibility

Status: Draft v1 (candidates and prices verified 2026-12-29; no device tested yet) · Owner: Founder · Last updated: 2026-12-29 · Evidence: `Docs/Research/Raw/A4-hardware-integrations.md`

Statuses used below: **Candidate** (specifications and price read; not tested), **Test in M01** (in the benchmark purchase list), **Supported** (passed the M01 or M07 test matrix; none yet), **Not supported**. Prices are the figure shown on the named listing on 2026-12-29; marketplace prices change daily and mix GST-inclusive and exclusive amounts.

## 1. Receipt printers (80 mm and 58 mm)

| Model | Interfaces | Indicative price | Notes | Status |
| --- | --- | --- | --- | --- |
| TVS Electronics RP 3230 | USB, Ethernet, Serial, drawer port | MRP ₹9,995 (TVS store); RP 3230 ABW (Wi-Fi, Bluetooth, USB, LAN) ₹10,498 on Flipkart | 203 dpi, 230 mm/s, ESC/POS, QR and PDF417, BIS-certified, Indian brand with service network | Test in M01 |
| TVS RP 3200 Plus | USB, Serial, Ethernet | ₹10,996 (Flipkart) | 200 mm/s, triple interface | Candidate |
| Epson TM-T82X (80 mm; 58 mm variant exists) | USB + Serial or Ethernet | Not listed by Epson; resellers ₹10,900–12,800 in snippets (Low) | Best driver stack (Windows, Linux, ePOS SDK); no Indic font | Test in M01 |
| Epson TM-m30III | Ethernet, USB, Wi-Fi, Bluetooth 5.0 | ₹14,169 incl. GST (Moglix) | 300 mm/s; APD, OPOS, JavaPOS, CUPS drivers; premium | Candidate |
| Rugtek RP326 (Posiflex India) | USB, Serial, Ethernet | ₹8,800–10,500 in snippets (Low) | 250 mm/s; 3-year on-site warranty (head excluded) | Candidate |
| Generic 80 mm (PosBox, Xprinter rebrands) | USB + LAN | ₹4,451 (Flipkart) | What most small shops buy; firmware quirks, slower raster; must be tolerated | Test in M01 |
| Everycom EC-58 (58 mm) | USB | ₹2,716 (Flipkart) | Entry tier; 32-column receipts; 7-day warranty on the listing | Test in M01 |

Rules derived from the evidence:

- **Tamil is not a native font on any checked printer.** Tamil text is rendered with a Tamil-capable font (for example Noto Sans Tamil) to a bitmap and printed as a raster image: `GS ( L` / `GS 8 L` on Epson-class firmware, falling back to `GS v 0` or `ESC *` on budget firmware. English-only receipts keep a fast text path.
- Two print paths: raw ESC/POS (USB printer class, virtual COM or TCP port 9100) for speed, cutter and drawer control; Windows driver (GDI) for devices without reliable ESC/POS.
- Receipt templates ship at 48 columns (80 mm) and 32 columns (58 mm).
- Cash drawer kick: `ESC p` pulse on the printer's 6-pin RJ11/RJ12 port (pins 2 and 5 drive, pin 4 is +24 V on Epson-class printers); status via `ESC u` where supported.

## 2. Kitchen printers (R2)

| Model | Why | Price | Status |
| --- | --- | --- | --- |
| Epson TM-U220B (impact, 76 mm, two-colour ribbon) | Plain paper survives kitchen heat; red for modifiers and voids; Ethernet, Serial or USB models | ₹11,000–12,000 in snippets (Low) | Candidate (R2) |
| LAN-connected 80 mm thermal (Xprinter XP-Q80K class) | Budget route | Not verified in India | Candidate (R2) |
| Kitchen Display System on a tablet or Windows screen | Heat-proof alternative to paper | — | Planned (R2) |

## 3. Barcode scanners

| Model | Type | Interfaces | Indicative price | Status |
| --- | --- | --- | --- | --- |
| TVS BS-i201G | 1D/2D imager | USB | ₹4,999 (TVS list); ₹3,899 (Moglix) | Test in M01 |
| Zebra DS2208 | 1D/2D imager | USB (HID default), RS-232, keyboard wedge | ₹7,500–7,800 (GeM snippets) | Test in M01 |
| Zebra LS2208 | 1D laser | USB, RS-232, keyboard wedge | ₹6,490 incl. GST (Moglix) | Candidate |
| Honeywell Voyager 1200g | 1D laser | USB, keyboard wedge, RS-232 | Not verified in India | Candidate |
| TVS BS-C101 Star / BS-L100 Plus | 1D laser | USB | ₹1,990–2,950 (IndiaMART, Moglix snippets) | Candidate (1D-only shops) |

Rules:

- **2D imagers are the recommended baseline.** GS1's Sunrise 2027 position (July 2026): by the end of 2027 all retail POS systems should read a defined set of 2D barcodes (GS1 DataMatrix, Data Matrix and QR Code with GS1 Digital Link). The POS parses GS1 element strings (GTIN `01`, batch `10`, expiry `17`) and Digital Link URIs. No India-specific mandate was found.
- Prefer USB-COM (virtual serial) or HID with a configured prefix and suffix so scans cannot land in the wrong window; ship a scanner programming sheet.
- 1D-only shops are supported with manual GTIN entry as the fallback.

## 4. Label printers

| Model | Language | Interfaces | Indicative price | Status |
| --- | --- | --- | --- | --- |
| TSC TE200 series (sold in India as "TE244"; TE200/TE210 203 dpi) | TSPL-EZD with EPL, ZPL, ZPL II and DPL emulation; free Windows drivers | USB; TE210 adds Ethernet, RS-232, USB host | ₹14,807 (Flipkart "TE244"); ₹10,500–11,800 (GeM, IndiaMART snippets) | Test in M01 |
| TVS LP 46 Neo | Not verified (confirm TSPL/EPL/ZPL with TVS) | USB, Serial | ₹13,499–14,799 | Candidate |
| Zebra ZD230 | ZPL II, EPL 2 | USB; Ethernet, Bluetooth or Wi-Fi as factory options; no serial | ₹12,400–14,000 (IndiaMART) | Candidate |

Rules: generate labels as ZPL (native on Zebra, emulated on TSC) with a Windows-driver fallback; direct-thermal labels for grocery shelf and price labels (38×25 and 50×25 mm; about ₹160–300 per 1,000), thermal-transfer with 300 m ribbon for textile and electronics tags (50×38, 75×50 mm). Label templates carry the Legal Metrology fields listed in `Compliance-Requirements.md` §4.2. Built so far (WSO-042, ADR-021): item labels and labels for goods weighed in front of the buyer, 50×25 and 50×38 mm, printed by the browser through the printer's driver, with one barcode module of 0.375 mm (three dots at 203 dots to the inch; the GS1 General Specifications allow 0.264 to 0.660 mm at the counter, RC-088). An EAN-13 is then 42.4 mm wide with its quiet zones, so no 38 mm label is offered yet. Since WSO-046 a label may carry a QR code instead (ADR-022), at 0.5 mm a module (four dots at 203 dots to the inch; GS1 gives 0.396 to 0.743 mm for a QR code at the counter, RC-095): it needs a scanner that reads 2D codes, which is the baseline recommended in §3, and the laser scanners many shops own do not read it. Not tried on any printer or scanner; ZPL and TSPL, where the printer draws the bars itself, and the scan on two scanner models are WSO-045. Since WSO-044 the pack label (ADR-023) is offered on 50 × 38, 75 × 50, 100 × 75 and 100 × 150 mm: its letters grow with the pack, from 1.0 to 6.0 mm, and the larger ones need the room. A TE200-class printer takes media 20 to 112 mm wide and prints 108 mm at most at 203 dots to the inch (TSC's datasheet, kept under `Docs/Research/Raw/sources/`), so a label 100 mm wide fits; none of this is tried on a printer yet (WSO-045).

## 5. Weighing scales

| Model | Interface | Indicative price | Notes | Status |
| --- | --- | --- | --- | --- |
| Essae DS-252 | RS-232 and Bluetooth are **optional extras**; USB not listed | ₹11,000 excl. tax (IndiaMART) | Must be ordered with the RS-232 option; serial protocol document not published (obtain from Essae) | Test in M01 |
| Essae SI-810LPR (label-printing scale) | RS-232 and Ethernet; Wi-Fi optional | ₹50,000 (IndiaMART); ₹28,000–44,000 in snippets | 5,000 PLUs; prints barcodes and QR; PLU and price lists pushed from PC software; weight and price-embedded EAN-13 layout not published | Candidate (supermarkets) |
| Budget scales (Goldtech and similar) | None | ₹2,400–4,500 | Most kirana scales have no PC port: manual weight entry is the default flow | Not supported (manual entry) |

Rules:

- The POS never alters a weight read from a verified scale and records the scale identity on the bill; the scale must be a model-approved, verified (stamped) instrument (Legal Metrology (Approval of Models) Rules 2011; verification periodicity in `Compliance-Requirements.md` §4.1).
- Weight-embedded barcodes: configurable per store — prefix (GS1 restricted-circulation prefixes `02`, `20`–`29`; `04` for company-internal fixed items), item-reference length, weight or price mode, decimals, optional price check digit. Never generate `890`-prefixed numbers without a GS1 India licence. GS1 India's own allocation within `20`–`29` could not be verified. Built in WSO-042 as the standard has it (GS1 General Specifications Release 26.0, read from GS1's site: RC-084 to RC-087): item numbers under `04` by default, weighed barcodes under `02` or `20`–`29` in one of the four recommended layouts, the verifier digit worked and checked as in section 7.9, and no number under any other prefix.

## 6. Cash drawers, displays, terminals

| Item | Verified | Price | Status |
| --- | --- | --- | --- |
| Cash drawer, RJ11/RJ12, 24 V, 4–5 bill and 8 coin | Swaggers, WT Electronic, Rugtek CR410, APG CD55H on IndiaMART | ₹2,500–5,800 | Test in M01 (one unit) |
| Customer pole display VFD 2×20 | Posiflex CD-460, RS-232 | ₹5,000 excl. tax | Candidate; alternative is a second HTML screen |
| POS all-in-one terminals | Posiflex PS-3316 ₹44,500–58,000; TVS TP 415C Pro ₹52,000 (snippets) | 10× a printer | Not required; the POS runs on 1366×768 non-touch screens |
| Android payment terminals (Pine Labs Plutus Smart, Razorpay POS devices) | Third-party apps allowed only after the provider's security review; Pine Labs "Wired" and "Cloud" integration modes connect a PC billing system to the terminal | Usually rented from the acquirer | R1.x integration via provider APIs; no on-device app before R3 |
| PhonePe and Paytm Android POS devices, soundboxes | Closed devices; no public API for soundboxes | — | Confirm payments through gateway webhooks only |

## 7. Windows support matrix

| Item | Verified fact (Microsoft pages, 2026-12-29) | Product rule |
| --- | --- | --- |
| Windows 10 | Support ended 2025-10-14; Consumer Extended Security Updates run to 2027-10-12 (free with settings sync, Rewards points, or US$30 equivalent; 22H2 Home or Pro) | Windows 10 22H2 supported while ESU runs; installer detects Windows 10 and shows ESU guidance (OD-016) |
| Windows 11 | Minimum 1 GHz dual-core 64-bit CPU, 4 GB RAM, 64 GB storage, TPM 2.0, UEFI; 24H2 Home and Pro servicing ended 2026-10-14; 25H2 to 2027-10-13; 26H2 to 2028-10-10; WMIC and PowerShell 2.0 removed in 25H2 | QA on 25H2 and 26H2; installer and health scripts must not use WMIC or PowerShell 2.0 |
| Reference low-end PC | No market data found on typical shop PCs | Windows 11 minimums (4 GB, 64 GB) as the floor; 8 GB and an SSD recommended; HDD run included in M01 (B1) |

## 8. Kits (indicative, from the prices above)

| Kit | Contents | Indicative cost |
| --- | --- | --- |
| Lite counter kit | Generic 80 mm USB+LAN printer (₹4,451), TVS BS-i201G 2D scanner (₹3,899–4,999), RJ11 cash drawer (₹2,500) | about ₹11,000–12,000 |
| Retail counter kit | TVS RP 3230 (₹9,995–10,498), Zebra DS2208 or TVS BS-i201G, drawer (₹3,000), TSC TE200-class label printer (₹11,000–14,800) | about ₹30,000–35,000 |
| Retail counter kit with scale | Retail kit plus Essae DS-252 with RS-232 (₹11,000 + option) | about ₹42,000–48,000 |
| Supermarket add-on | Essae SI-810LPR label scale | ₹28,000–50,000 |

Kits are sold and installed by partners at their prices; Webshopify publishes the tested-model list, not retail prices.

## 9. M01 purchase list

One each: TVS RP 3230 (or ABW), Epson TM-T82X, generic 80 mm (PosBox class), Everycom EC-58; TVS BS-i201G and Zebra DS2208 scanners; TSC TE200-class label printer with 50×25 direct-thermal and 50×38 thermal-transfer stock; Essae DS-252 with RS-232 option and a USB-serial adapter; one 24 V RJ11 drawer; one low-end PC (4 GB, HDD) and one mid PC (8 GB, SSD) on Windows 11 25H2 and one Windows 10 22H2 machine with ESU. Indicative total about ₹75,000–90,000 before taxes (OD-006 budget).

## 10. Unverified items carried forward

Amazon.in prices (not readable); Xprinter-branded India prices; TSC "TE244" as an official model name; TVS LP 46 Neo printer language; Zebra Windows driver page; Essae serial protocol and the SI-810 barcode layout; GS1 India prefix allocation within 20–29; Epson's exact ESC/POS raster-command deprecation status; typical shop PC specification.
