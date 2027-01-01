# Where Rust would help, measured

Date: 2027-01-01 · Asked by the owner · Status: the owner chose Rust for pictures on 2027-01-01; built (WSO-075, ADR-051)

Measured on the company's server (Intel Core i7-7700K, Linux, Node 22.24.0, Rust 1.97.1), which had other work at the same time. Figures are the middle of several runs; they compare, they do not say how fast a shop's PC is.

## What was measured

| Part | Now | With Rust | What else helps |
| --- | --- | --- | --- |
| Finding an item by a spoken name, 5,000 items | 94 ms | 14 ms | The same TypeScript without needless lists: 31 to 39 ms. Done (WSO-075) |
| The same, 100,000 items | 1.9 to 2.7 s | 0.26 s | the same: 0.7 to 0.9 s |
| One photo of 12 megapixels into three sizes (WebP) | not built yet; `sharp`, a library in C: 410 ms, 151 MB | 277 ms, 60 MB | — |
| Import of 2,000 items | 7.6 s, of it 6.0 s waiting for the database | at best the other 1.6 s | Writing rows together instead of one by one |
| First page | 29 ms, nearly all the database | no gain to notice | — |
| Item search | 23 ms, of it 16 ms the database | a few ms at most | — |
| Website page with 500 items | 78 ms, of it 32 ms the database | at most 46 ms, and it is kept for a minute | — |
| The counter's window: Electron, or Tauri (Rust) with the store in Node | 122 MB after an hour; 105 MB packed | 274 MB; 22 MB packed | `Technology-Benchmark-Report.md` §7, measured 2026-12-31 on Windows |
| Memory of the whole API | 67 MB | less, not measured | — |

## What it means

1. **Yes: pictures.** New code, nothing to rewrite, less memory on a server that other programs share, and a decoder for files from strangers written in a language that is safe with memory. A small program of its own that takes a file and gives back sizes.
2. **Perhaps later: the spoken name search**, if shops use it with very many items on slow PCs. The TypeScript is fast enough for 5,000.
3. **Not now: the counter in Tauri.** Smaller download, more memory. It would also need the store that must not lose a bill written anew. ADR-002 decides this on a real shop PC.
4. **No: API, web pages, tax and bill arithmetic.** The time goes to the database, and the arithmetic is shared by counter, cloud and browser; a second copy in another language could differ by a paisa.

A rewrite of the whole was not tried. About 37,000 lines of TypeScript (without tests) would have to be written and proven again.
