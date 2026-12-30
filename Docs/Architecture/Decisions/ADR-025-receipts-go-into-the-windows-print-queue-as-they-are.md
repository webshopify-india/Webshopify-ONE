# ADR-025 — Receipts go into the Windows print queue as they are, and the counter watches them leave it

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-006 · Acceptance: AC-POS-010 · Extends ADR-024

## Context

Most receipt printers on the purchase list are connected by USB and known to Windows only through their driver (`Hardware-Compatibility.md` §1). ADR-024 left them without a road. A cashier must not see a print dialog, and knife, drawer and the printer's own letters need raw commands, which a driver that draws pages does not pass on.

## Decision

1. **The receipt is put into the printer's queue as raw bytes**, with Windows' own functions (`winspool.drv`), as Microsoft describes it ([Send data directly to a printer](https://learn.microsoft.com/en-us/windows/win32/printdocs/sending-data-directly-to-a-printer), read 2026-12-31). Drivers of the newer kind drop data called `RAW`; for them it is called `XPS_PASS`, and the driver's own attributes say which it is ([KB 2779300](https://learn.microsoft.com/en-us/previous-versions/troubleshoot/windows/win32/v4-print-driver-raw-mode-pcl-postscript)).
2. **Only a receipt that has left the queue counts as sent.** The counter asks Windows about its job. One that is still there after 5 seconds, or 30 while Windows says that it is printing, is taken out of the queue, and the screen says that the receipt did not come. Taken out, because it would otherwise come later beside the one F9 brings, and both would say "original".
3. **None of these calls runs on the thread that answers the window.** Microsoft warns that they may take long.
4. **`koffi` 3.6.0 (MIT) makes the calls.** It is loaded only on Windows and only for such a printer. It brings compiled code, so an installer has to carry it (M07).
5. **The printer is chosen on a page of the counter (F12)** and kept in the counter's own store: a printer in Windows, one on the network, or none; paper of 80 or 58 mm; and a test page that is no bill and opens no drawer. The window may name a queue or a network address. It may not name a file: that would let it write anywhere.

## What is not known

- No real printer has seen any of this. On Windows Server 2025 the queues of the test end in files, so what a printer would be sent is read byte by byte.
- **No paper** is noticed only where the printer's driver tells Windows. Which of the printers on the purchase list do is to be seen with them (ISS-075 stays open).
- A receipt taken out of the queue half printed cannot be told from one that never began. The bill is safe either way.

## Alternatives

- **Print through Electron's own silent printing.** Draws a page through the driver: no drawer, no knife under our control, slower. It stays as the fallback for a printer that knows no ESC/POS.
- **Share the printer and copy the file to it.** Needs no compiled code, and needs sharing switched on at every shop.
- **A small program of our own (C# or Rust) beside the counter.** One more thing to sign, install and update.
