# Technology Benchmark Plan (M01)

Status: Draft for founder approval · Owner: Founder · Last updated: 2026-12-29 · Gate: G06 (target 2027-02-15)

## 1. Purpose

Settle the technical questions that would be expensive to get wrong after design freeze: the desktop runtime for the Windows POS, Tamil receipt printing, hardware input paths, offline storage and sync, and performance on the kind of PC a small shop actually owns. Results go to `Technology-Benchmark-Report.md` and drive `ADR-002 Desktop runtime`.

## 2. Questions to answer

| # | Question | Decision it feeds |
| --- | --- | --- |
| Q1 | Electron or Tauri for the same Angular POS screens on a low-end Windows PC? | ADR-002 |
| Q2 | Can we print Tamil and English receipts reliably on common ESC/POS printers? | POS receipt design, tested-printer list |
| Q3 | Do barcode scanners (HID), weighing scales (serial), label printers and cash drawers work from the chosen runtime without native code per device? | Hardware integration approach |
| Q4 | Does an offline SQLite store with an outbox sync meet the write and lookup targets with 100,000 products? | Offline-Sync-Architecture |
| Q5 | What is the minimum PC the POS can run on acceptably? | Minimum specification, OD-016 |

## 3. Prototype scope

One Angular application with three screens: billing (barcode entry, item list, totals, payment), product search, and a settings page for printer and scale. Same build packaged twice: Electron and Tauri 2. Local data in SQLite (better-sqlite3 for Electron; Tauri SQL plugin or sidecar for Tauri). A small Node or NestJS sync endpoint with idempotent receipt of bills. Catalogue seeded with 100,000 synthetic products and 5,000 synthetic bills.

## 4. Reference hardware

| Item | Reference | Why |
| --- | --- | --- |
| Low-end PC | Windows 11 23H2 or later, Intel Celeron or Pentium class or 8th-generation i3, 4 GB RAM, SATA SSD; second run on HDD | Typical small-shop PC; HDD run shows worst case |
| Mid PC | Windows 11, i5, 8 GB RAM, NVMe SSD | Typical departmental store |
| Display | 1366×768 and 1920×1080 | Both common |
| Receipt printers | Two ESC/POS models from the tested list in `Hardware-Compatibility.md` (one 80 mm USB and LAN, one 58 mm USB) | Tamil raster printing on both |
| Scanner | One 1D and one 2D HID scanner | QR and EAN |
| Label printer | One TSPL or ZPL desktop label printer | Code 128 and QR labels |
| Weighing scale | One retail scale with RS-232 or USB-serial output | Loose goods |
| Cash drawer | RJ11/RJ12 drawer connected to the printer | Kick command |
| Customer display | Optional VFD or secondary screen | Secondary |

Purchase list and indicative prices: `Hardware-Compatibility.md`.

## 5. Measurements and pass thresholds

Targets come from the December 2026 draft and become acceptance criteria once measured.

| ID | Metric | Procedure | Pass |
| --- | --- | --- | --- |
| B1 | Cold start to billing screen ready | Reboot, launch, stopwatch and in-app timestamp; 5 runs | ≤ 5 s on low-end SSD; record HDD |
| B2 | Local barcode lookup | Scan 100 barcodes; measure keypress-to-row-render | p95 ≤ 100 ms |
| B3 | Add item to bill | 100 adds including tax computation | p95 ≤ 150 ms |
| B4 | Save bill locally (atomic commit) | 500 bills of 10 lines | p95 ≤ 500 ms |
| B5 | Receipt print dispatch | Save-to-spooler time, 50 receipts, Tamil and English | ≤ 1 s |
| B6 | Memory | Working set after 1 hour of simulated billing | Record; Tauri vs Electron delta reported |
| B7 | Installer size and install time | Clean install | Record |
| B8 | Offline endurance | Disconnect network, bill 7 simulated days, reconnect | 0 lost, 0 duplicate bills after sync |
| B9 | Crash recovery | Kill process and cut power during save, 20 trials each | 0 committed bills lost; incomplete bill recoverable or cleanly discarded |
| B10 | Sync throughput | 5,000 queued bills sync | Record; no server duplicates |
| B11 | Tamil receipt legibility | Print 10 receipts per printer; check glyph shaping, conjuncts, numerals, alignment | Readable by two Tamil readers; no clipped glyphs |
| B12 | Scanner input | 1D and 2D codes including weight-embedded EAN-13 | 100 percent parsed |
| B13 | Scale read | 50 weight reads during billing | Stable weight captured within 1 s |
| B14 | Label print | 50 labels with Code 128 and QR | All scan on both scanners |
| B15 | Drawer kick | 20 openings | 100 percent |
| B16 | Silent printing | Print without dialog to a named printer | Works on both runtimes or the gap is documented |

## 6. Decision rule for ADR-002

Choose Electron unless Tauri meets every pass threshold and at least one of: memory lower by 40 percent or more on the low-end PC, cold start faster by 2 seconds or more on HDD, or Electron fails a hardware test that Tauri passes. Development speed and plugin maturity are recorded as qualitative factors. If both fail a hardware test, evaluate a small native helper service before considering a .NET shell.

## 7. Deliverables

- `Docs/Research/Technology-Benchmark-Report.md` with raw numbers, machine specifications, screenshots of receipts, and defects found
- `Docs/Research/Hardware-Compatibility.md` updated with tested models and results
- `Docs/Architecture/Decisions/ADR-002-desktop-runtime.md`
- Prototype source lives wherever the technical lead decides (this repository now holds application code under OD-019, or a separate folder); the benchmark build is not product code and ADR-002 stays provisional until G06

## 8. Timeline

| Dates | Work |
| --- | --- |
| 2027-01-05 to 01-12 | Hardware procured; prototype screens; SQLite seed |
| 2027-01-13 to 01-26 | Electron and Tauri packaging; printing and devices |
| 2027-01-27 to 02-06 | Measurements on both PCs; endurance and crash tests |
| 2027-02-07 to 02-12 | Report, ADR-002 draft |
| 2027-02-15 | G06 review |
