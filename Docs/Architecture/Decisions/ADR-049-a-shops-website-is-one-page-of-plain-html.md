# ADR-049 — A shop's website is one page of plain HTML

Status: Accepted · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-073 · Features: first part of F-SITES-002, F-SITES-004, F-SITES-005, F-SITES-007, F-STORE-001 · Builds on ADR-005, ADR-011

> Since WSO-080 the page is made by the engine, in Rust, with the same words and the same bytes (ADR-056).

## Decision

1. **One page with what people look for first**: name, a few words, opening hours, address, phone and WhatsApp, and the items the shop chooses, with their prices. In Tamil and in English, each at its own address; what is written in one language only stands in both.
2. **Made by the API as finished HTML, without any script.** Besides the shop's own pictures (ADR-051) it asks for no second file, so it is quick on a slow phone, and nothing a shop writes can run: its policy allows one style, named by its content, and nothing else. This replaces the separate Angular server (`sites-web`) for these pages; that program stays for the online store (M09), whose basket needs one.
3. **Under a host of its own for each shop, never under the application's** (ADR-011). The gateway knows six paths of such a host and leads nowhere else. The domain is not chosen (OD-011): until `WSO_SITES_ZONE` is set, an owner can write, save and look at the site, and publishing is refused with the reason.
4. **Words are published, items follow.** Texts are a draft until the owner publishes. Which items are shown, and their prices, are always those of the item list, within a minute. Nothing is shown before the owner chooses it.
5. **A visitor learns no more than the page says**: no cost price, no stock, no code or id. A host without a site, one taken down and one of an ended demo get the same answer.
6. **Found by address in the database too.** A visitor's question names one address and can read that one row; the site itself is then read as that shop (row-level security, migration 0031).
7. **An address stays once published**; it is on bags and boards by then. Addresses that could pass for the platform's own are refused.
8. **A demo's site is not for search engines and closes with the demo**, as anybody can start one. A paid shop's site stays up while its account is read-only. It can be taken down at any time.
9. **The preview is the very page**, in a frame with an empty sandbox: no script, no part in the application. The security baseline fails if such a frame is ever opened further.

## What is left

- The domain (OD-011), with its wildcard leading to the tile. Nobody outside can open a shop's site before that.
- More pages, templates and blocks (F-SITES-001, 002, 003, 008); the shop's own domain (F-SITES-006); a contact form; changing an address with a redirect; going back to an earlier version.
- One shop, one page: a shop with several branches writes one address. At most 500 items.
- Group names made by an import have no Tamil, and stand in English on the Tamil page.
- Goods that may not be advertised: settled in ADR-050.
- Measured with Lighthouse 13.9.1 (WSO-074): 50 items, mobile, 100 for performance and accessibility, 92 for SEO, first content after 0.7 s. What SEO misses is a robots.txt that Lighthouse cannot fetch from inside a page with so strict a policy; the file itself is there.
