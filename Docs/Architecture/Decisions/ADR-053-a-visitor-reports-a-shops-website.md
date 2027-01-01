# ADR-053 — A visitor reports a shop's website

Status: Accepted · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-077 · Builds on ADR-049, ADR-051 and ADR-052 (the first feature in Rust)

## Decision

1. **A link at the foot of every shop's website** leads to a form, in Tamil and English, without a script: what is wrong, details, and a way to be reached if the visitor likes.
2. **The report goes to the platform, not to the shop.** The application can add a report and count those that wait; the database does not let it read what was written. It is not in the shop's download either, which says so.
3. **Who reported is forgotten** when the report is dealt with. No address of the visitor's line is kept with it.
4. **Against floods**: six a minute from one line, fifty waiting for one shop, a field that only programs fill in. Whoever sends more is thanked all the same.
5. **Read and decided on the server's own command line**, by a command that runs once: `reports`, `report-done`, `site-close`, `site-open`. There is no page on the internet that can close a shop's website, and so none to break into. The watcher says how many wait, and nothing of what they say.
6. **Closing a site**: visitors find nothing at once, its pictures are no longer handed out, the shop reads the reason and cannot publish around it, and its history says so. Everything the shop wrote stays. The application's role can neither set nor lift it.

## The service behind it

`apps/engine`, in Rust with axum and tokio-postgres: one file of 3 MB in an image that holds nothing else, 1.3 MB of memory when idle. It signs in as the application does, under the same row-level security. It ends itself when it hangs for a minute, and answers in both languages when the database is away.

## What is left

- **Nobody is told by phone** before the watcher's bot is set up (OD-035). Until then somebody has to look.
- No page for the platform's people; with many reports the command line will not do.
- The shop cannot answer inside the application; it is told to get in touch.
- How fast a report has to be looked at, and what the law asks of a platform that carries other people's pages, has not been looked up [UNVERIFIED]. To be settled before the sites are open to everybody, with the legal texts (OD-026).
