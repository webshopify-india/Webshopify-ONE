# ADR-030 — The counter's installer: for one person, without questions, made without Wine and not published

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-053 · Feature: F-POS-017 (the first half; updates by themselves are not built)

## Context

The billing counter ran only from the project's folder. The owner needs a file that a shop's PC can install. There is no code-signing certificate yet (`Technology-Stack.md`), and the repository is public (OD-020).

## Decision

1. **electron-builder with NSIS**, one double click and no question. It installs for the person who is signed in to Windows and needs no administrator; the counter's secret is sealed for that person anyway (ADR-026).
2. **Bills outlive the program.** An update keeps the shop, the bills and the unfinished bill; removing the program leaves its data in `%APPDATA%\Webshopify One Counter`.
3. **The installed program is a counter and nothing else.** It cannot be started as Node, takes no options for it, and runs only its own packed files (Electron's fuses). It runs no code that is not in it.
4. **The packaging tool lives apart**, in `tools/counter-installer` with a lockfile of its own. It brings some 300 packages that nothing else needs, and with them known weaknesses that would otherwise count for every server image and check.
5. **Made on Linux as on Windows.** The one step that asked for Wine is done with electron-builder's own reader on both, so that what is tried on Windows was made in the same way. Both print one number over all files of the program; the same number is the same program.
6. **Not published.** A file that a job of a public repository leaves behind can be fetched by anybody with an account at GitHub. The job tries the installer and keeps nothing; the owner's file is made on the company's server.
7. **Versions are days** (`2026.12.31`, `Release-Plan.md` §1), and the counter tells the cloud its own.

## What is missing before a shop gets it

- **A certificate.** Without one Windows warns of an unknown publisher at the first start, and some virus scanners are stricter.
- **Updates by themselves** (AC-POS-015): a newer file installed over the old one works; nothing fetches it yet.
- **It is a test build.** Its window and every receipt say so.

## Alternatives

- **MSI or MSIX.** For companies that manage PCs from one place, and for the Store; a shop has neither.
- **Installing for everybody on the PC.** Needs an administrator, and a second person could not open the secret anyway.
- **A ZIP.** No link, no entry in Windows, no update over it.
