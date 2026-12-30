# ADR-002 — Desktop runtime for the Windows POS

Status: Accepted provisionally (OD-019, 2026-12-29); the M01 benchmark (target 2027-02-15, gate G06) can reopen it · Date: 2026-12-29 · Deciders: Founder

## Context

The POS must run on low-end Windows PCs in shops, start fast, bill in under a second, print Tamil and English receipts silently to ESC/POS printers, read barcode scanners and weighing scales, open cash drawers, store data locally in SQLite and auto-update. The team's strength is Angular and TypeScript. Candidates: Electron, Tauri 2, a .NET shell hosting a web view.

## Current position

**Electron is preferred** because of development speed with the existing Angular codebase, mature silent-printing and auto-update tooling, and the breadth of Node.js device libraries. **Tauri 2 is the benchmark candidate** for lower memory use and smaller installers, using the Windows WebView2 runtime. A .NET shell is the fallback if both fail a hardware test.

The December 2026 draft listed Electron as the final choice in its summary table while its body called for a benchmark first; this ADR records that the decision is not final until the benchmark in `Docs/Research/Technology-Benchmark-Plan.md` is complete.

## Provisional acceptance (OD-019)

On 2026-12-29 the founder authorised production development ahead of the gates. Electron is therefore the working runtime for `apps/pos-desktop` from the first commit, behind the device adapter layer described under Consequences. The M01 benchmark still runs in January and February 2027. This decision is reopened only if Electron fails a hardware test or Tauri wins by the decision rule below; in that case the adapter layer limits the rework to packaging and device access.

## Evidence gathered on 2026-12-29 (before the benchmark)

- `apps/pos-desktop` is pinned to 45.8.3, the newest 45 on npm on 2026-12-31. When this record was written: Electron 45.8.2 is current (Chromium 156, Node 24.24.0); 46 reaches stable about 2027-01-05 with Node 26; majors every eight weeks with the latest three supported. `webContents.print()` documents `silent` and `deviceName`; `getPrintersAsync()` lists system printers. Raw ESC/POS is available through `node-thermal-printer` 4.7.0 (TCP, driver-name and file interfaces) and `serialport` 13.
- Tauri 2.13.1 is current and uses WebView2 on Windows; Tauri 3 is alpha. There is no official printer plugin (proposal closed as duplicate in March 2026); the community ESC/POS plugin is single-maintainer with 31 stars.
- No official memory or installer benchmark exists for either. The most controlled third-party Windows 11 test found idle memory near parity (about 142 MB versus 143 MB) and installer size 1 MB versus 116 MB. Installer size is Tauri's consistent win; memory is not.
- Windows code signing is needed for either runtime; Microsoft Artifact Signing Public Trust is unavailable to Indian organisations, so an OV certificate from a CA is budgeted (`Technology-Stack.md`).

Sources: `Docs/Research/Raw/A3-technology-platform.md`.

## Decision rule

Choose Electron unless Tauri meets every pass threshold in the benchmark plan and at least one of: working-set memory lower by 40 percent or more on the low-end PC; cold start faster by two seconds or more on an HDD machine; or Electron fails a hardware test that Tauri passes. Plugin maturity for printing, serial and SQLite, and the effort to maintain Rust code, are recorded as qualitative factors.

## Consequences (either choice)

- The Angular POS application is built once and packaged by the chosen shell; device access goes through a thin, testable adapter layer so the shell can change without rewriting screens.
- Installer signing, auto-update channel and crash reporting are part of M07 regardless of runtime.
- Measurements, machine specifications and the decision are recorded here when G06 passes.
