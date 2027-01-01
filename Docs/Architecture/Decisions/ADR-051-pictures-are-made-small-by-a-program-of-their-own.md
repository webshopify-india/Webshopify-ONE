# ADR-051 — Pictures are made small by a program of their own, in Rust

Status: Accepted · Date: 2027-01-01 · Deciders: Founder (Rust for this part, 2027-01-01), engineering · Task: WSO-075 · Features: first part of F-SITES-008 · Builds on ADR-049 and ADR-050 · Measured in `Docs/Research/Rust-Assessment.md`

## Decision

1. **One picture of the shop, and one for each item**, up to 300 items. Seen at once on a published site, as the choice of items is.
2. **Rust where it was measured to help, and only there.** `apps/pictures` reads a JPEG, PNG or WebP and writes the sizes a page needs. In the trial it took a third less time and 40 percent of the memory of the usual library. The rest of the product stays in TypeScript: its time goes to the database, and the arithmetic of bills must exist once.
3. **A process of its own for each picture**, without the API's settings, for ten seconds at most, two at a time. A damaged or hostile file can end that process and nothing else. Reading is done in Rust throughout; only the writing of WebP is a library in C, and it sees no byte of the file.
4. **What was sent is not kept.** The small files are made from the pixels, so that the place and time a phone writes into a photo are gone. The browser makes the photo small before sending it: less to send, and the place never leaves the phone.
5. **Kept in the database** for now: under the fence between shops, in the backups, and in the download of all data as files. A shop with every picture it may have takes some 5 to 10 MB. With many such shops they move to object storage (`Technology-Stack.md`).
6. **Under the shop's host only**, and only what stands on the page: an item that is hidden or may not be shown takes its picture with it. Names are random and new for each picture; browsers keep one for a day, so one that was removed may be seen that long.
7. **The preview carries its pictures inside**, the first sixty, as it can fetch nothing (ADR-049, point 9).

## Consequences

- Whoever builds the API's tests needs Rust. `node apps/pictures/run.mjs` keeps its downloads inside the project's folder. The image is built with Rust's own image, and holds only the finished program of 2.3 MB.
- CI asks for known advisories against the Rust packages (baseline SB-43).
- Without the program the API runs as before and says that pictures cannot be added right now.

## What is left

- Photos from an iPhone in HEIC open only where the browser can read them; elsewhere the page asks for JPEG.
- Nobody checks what a picture shows. The page asks for own pictures and for the consent of people on them; before the sites are open to everybody there has to be a way to report one.
- Several pictures for one item, pictures at the counter and on the store's pages.
