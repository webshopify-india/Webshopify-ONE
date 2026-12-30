# Technology Benchmark Report (M01)

Status: Part 1 of the report, the counter's store; Electron, Tauri and every device are still to come · Owner: Founder · Last updated: 2026-12-30 · Plan: `Technology-Benchmark-Plan.md` · Gate: G06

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
- **Everything else of the plan**: Electron and Tauri, cold start, memory, installer, printing, Tamil receipts, scanner, scale, labels, drawer (B1, B5 to B7, B11 to B16).
