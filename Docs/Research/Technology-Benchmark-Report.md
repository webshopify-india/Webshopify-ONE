# Technology Benchmark Report (M01)

Status: The counter's store, the billing screen, receipts without a printer, and Electron beside Tauri on a Windows server; the low-end PC, the hard disk and every device are still to come · Owner: Founder · Last updated: 2026-12-31 · Plan: `Technology-Benchmark-Plan.md` · Gate: G06

## 1. What is measured so far

The part of a billing counter that must not fail, without its screen: a bill saved on the counter's own disk with its number, and sent to the cloud once. The code is a library (`libs/domain/pos`) and not a throw-away: the counter needs it whichever window it runs in. The measuring program is `libs/domain/pos/src/testing/bench.ts`.

**This is not a shop's PC.** Company server: Intel Core i7-7700K, 31 GB, Linux, Node 22.24.0; the store on a SATA SSD of the cheap kind shops buy (Crucial BX500). Every time below has to be taken again on the low-end Windows PC of the plan, and on a hard disk.

| Plan | What | Asked | Measured | |
| --- | --- | --- | --- | --- |
| — | 100,000 items written, with both names searchable | — | 6.8 s, 38 MB | holds |
| part of B1 | Store opened and first barcode found | — | 0.63 ms | holds |
| part of B2 | Barcode to item, 1,000 times | p95 ≤ 100 ms with the screen | p50 0.03 ms, p95 0.04 ms, most 0.14 ms | holds |
| — | Item by the beginning of its name, Tamil and English, 500 times | — | p50 6.47 ms, p95 14 ms, most 25 ms | holds |
| part of B3 | Line added, tax worked out, draft on the disk, 100 times | p95 ≤ 150 ms with the screen | p50 1.35 ms, p95 1.78 ms, most 3.63 ms | holds |
| B4 | 500 bills of 10 lines, each on the disk | p95 ≤ 500 ms | p50 1.68 ms, p95 2.52 ms, most 10 ms | holds |
| B10 | 5,000 waiting bills handed over (no network in between) | record; no duplicates | 0.3 s, 5000 in the cloud | holds |
| B8 | Seven days offline (2,100 bills), then a line that failed 13 times | 0 lost, 0 twice | 2100 arrived, none lost, none twice | holds |
| part of B9 | Log torn at a random byte, 400 times (60 different lengths found) | no half bill, no gap | none | holds |
| part of B9 | Killed while saving, 60 times (192 bills printed before) | 0 saved bills lost | none lost | holds |

A saved bill is forced onto the disk before the counter says it is saved: 50 bills, 50 forced writes, counted with `strace`.

## 2. What it shows

- **No bill was lost, none doubled, no number skipped**, in 60 kills in the middle of saving, 400 logs torn at a random byte, and seven simulated days offline followed by a line that dropped both messages and answers.
- **Speed is no concern on the disk's side.** Saving takes about 2 ms where 500 are allowed. What is left for the screen and the printer is nearly all of the time.
- **Node's own SQLite will do** (`node:sqlite`, SQLite 3.54.1, with text search). No separately compiled module is needed, which saves work at every new version of Electron. Two reservations: Node 22 still calls it experimental, and it cannot encrypt the file (section 4).
- **Tamil search needs a setting.** SQLite's text search cuts Tamil words at their vowel signs unless marks are counted as letters. It is set and tested.

## 3. Found and put right on the way

The first run took 268 seconds to load 100,000 items: the old barcodes of an item were looked for without an index. With one it takes 7.

## 4. Not shown, and open

- **A power cut.** `kill -9` and torn logs come close, but whether a disk keeps what it says it has kept shows only when the plug is pulled (B9, on the PC itself).
- **Encryption at rest.** `Offline-Sync-Architecture.md` §12 asks for it; Node's SQLite has none. Either another SQLite build with encryption, or the disk's own (BitLocker). To be decided with ADR-004 at G07.
- **The cloud's side** is a reference written for the test, not the API. B10 has no network in it.
- **Everything else of the plan** that needs a shop's PC or a device: a start after a reboot, an installer, printing on paper, scanner, scale, labels, drawer (B1, B7, B11 to B16). Sections 5 to 7 hold what has been measured since.

## 5. The billing screen in Electron (part 2, 2026-12-31)

The Angular screen in Electron 45.8.3 over the same store, with 100,000 made-up items (`apps/pos-desktop`, measured by `apps/pos-desktop/e2e/measure.ts`). Same server as above, drawn on a virtual screen without a graphics card. A step is timed inside the window, from the Enter that ends a scan to the first frame drawn after it. The scanner is played by the program: no real one was connected.

| Plan | What | Asked | Measured | |
| --- | --- | --- | --- | --- |
| part of B1 | Program started to a field ready for the first scan, 5 times, its files already in memory | ≤ 5 s after a reboot, low-end PC | p50 0.43 s, most 0.48 s | not comparable: no reboot |
| B2, B3 | Scan to the line and the new total on the screen, 1,750 times | p95 ≤ 100 ms and ≤ 150 ms | p50 15.0 ms, p95 16.1 ms, most 22.1 ms | holds here |
| B4 with the screen | F10 to "saved" on the screen, 175 bills of ten lines | p95 ≤ 500 ms | p50 14.2 ms, p95 15.0 ms, most 29.5 ms | holds here |
| part of B6 | Working set of the four processes, after the start and after 175 bills in 35 seconds | record, after one hour | 460 MB, then 550 MB; pages the processes share are counted in each | recorded; the hour was not run |

The window's own process grew from 125 to 206 MB over those 175 bills. Whether it levels off is what the hour of B6 has to show (section 7: on Windows it does).

**Found by repeating a test that had failed once.** Scans typed without a pause lost an item in 10 of 24 runs, nearly always without a word: the answer to one scan emptied the field, in which the first digits of the next already stood, and the message about the broken code was wiped by the next good one. An answer does not touch the field now, and a code that is not found stays on the screen until Esc. 30 runs of 30 scans since: none lost.

## 6. Receipts, without a printer (2026-12-31)

Measured by `apps/pos-desktop/e2e/measure-receipts.ts`: 50 receipts of ten lines on 80 mm paper, from the key that saves the bill to the receipt in the printer's hands. The "printer" is a file on the same server; what a real one adds is not in it.

| Plan | What | Asked | Measured | |
| --- | --- | --- | --- | --- |
| part of B5 | 25 Tamil receipts, drawn as a picture | ≤ 1 s | p50 28 ms, p95 54 ms, most 81 ms; about 130 KB each | holds here |
| part of B5 | 25 English receipts, in the printer's letters | ≤ 1 s | p50 6 ms, p95 11 ms, most 12 ms; about 2 KB each | holds here |

B11 (two Tamil readers, ten printed receipts on each printer) and B15 (drawer) need the printers. Pictures of both widths: `Docs/Design/screens/pos/receipt-ta-80.png` and `receipt-ta-58.png`.

## 7. Electron and Tauri beside each other on Windows (2026-12-31)

The same window, the same counter logic and the same 100,000 made-up items, once in Electron 45.8.3 and once in Tauri 2.13.1. In Electron the logic runs inside the program. In Tauri it runs as a Node program beside the window, because the counter's store is written for Node; `apps/pos-desktop/tauri` holds that shell. Measured by `apps/pos-desktop/e2e/compare.ts` in the GitHub workflow `Counter benchmark (Windows)`, run 52832314686, commit `78bb6e2`.

**This is not a shop's PC either.** Windows Server 2025 in a data centre, AMD EPYC 7763, 16 GB, WebView2 158.0.4370.61, Node 22.24.0. It compares the two; it does not say how fast a shop will be. Scans are played by the program and the printer is a file. Up to B5 the two were measured one after the other, Electron first and still open while Tauri was measured, which may cost Tauri a little.

| Plan | What | Electron | Tauri |
| --- | --- | --- | --- |
| part of B1 | Start to a field ready for the first scan, 10 times, files already in memory: p50 / p95 | **470** / **708 ms** | 706 / 724 ms |
| B2, B3 | Scan to the line and the total on the screen, 250 times: p95 | 15.3 ms | 15.4 ms |
| B4 | F10 to "saved", 25 bills of ten lines: p50 / p95 | 17.6 / **24.8 ms** | **11.7** / 38.2 ms |
| B5 | F10 to a Tamil receipt in the printer's hands, 25 times: p50 / p95 | **18.9** / **26.2 ms** | 42.2 / 49.3 ms |
| B6 | Working set after the start (of it shared with no other program) | **311 MB** (79) | 387 MB (90) |
| B6 | The same after one hour and 840 bills | **122 MB** (53) | 274 MB (132) |
| part of B7 | On the disk / packed with 7-Zip; no installer was built | 359 / 105 MB | **87** / **22 MB** |
| part of B9 | Bills in the store after the program was cut off, of 840 | 840 | 840 |

- **Memory.** Tauri uses more, not less: WebView2 is the same browser engine as Electron's, in as many processes, and the Node program comes on top. That program is 25 MB of the 274; without it Tauri would still hold about twice as much as Electron. Both ran at the same time in that hour. Windows took memory back from both once they were running (311 to 138 MB and 387 to 252 MB within the first ten minutes), so the first figure is the one to plan a 4 GB PC by.
- **Growth.** Electron's unshared memory stayed between 52 and 62 MB from the tenth minute to the sixtieth. Tauri's went from 97 to 132 MB with a peak of 138; one hour does not show where it ends.
- **Speed.** No difference a cashier would notice; both are far inside the plan's thresholds.
- **Size** is Tauri's one clear win: a fifth of the download. Of its 87 MB, 83 are `node.exe`. A store rewritten in Rust would save nearly all of that and would mean a second copy of the code that must not lose a bill, or a new one.

An earlier run of two minutes (52830468329, on an AMD EPYC 9V74) says the same: start p50 353 and 534 ms, after the start 313 and 387 MB, after 53 bills 312 and 436 MB, 53 of 53 bills kept by both.

**Against the decision rule** (ADR-002): memory lower by 40 percent: no, it is higher. A cold start two seconds faster from a hard disk: not measured; the warm start is 0.2 s slower. A hardware test that Electron fails: none has been run. Electron stays the working choice, and G06 decides with the low-end PC.

## 8. Bills into the real cloud over a bad line (2026-12-31)

`apps/pos-desktop/e2e/replay.ts`, on the company server of §1: the counter's own store and sender against the built API and PostgreSQL 18.7 on the same machine. 5,000 bills of seven days, 1 to 19 lines each; 15 % of the batches never left, of the rest 20 % lost their answer and 10 % of the others were sent twice; the counter was closed and opened again now and then.

| Plan | What | Asked | Measured | |
| --- | --- | --- | --- | --- |
| B8 | Bills in the cloud after seven days without a line | 0 lost, 0 twice | 5,000 of 5,000, none twice; stock right for all 40 items | holds here |
| B10 | 5,000 waiting bills handed over | record; no duplicates | 162 s, 32 ms a bill, with 58 answers lost and 43 restarts, and other work on the machine | recorded |

There was no real network in between, and the counter was not on a shop's PC.
