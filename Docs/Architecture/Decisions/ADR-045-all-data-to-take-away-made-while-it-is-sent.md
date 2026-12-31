# ADR-045 — All data to take away, made while it is sent

Status: Accepted · Date: 2027-01-01 · Deciders: engineering; Founder to confirm · Task: WSO-069 · Feature: F-ADMIN-009 · Acceptance: AC-ADMIN-007 (measured on a developer's PC, not on staging)

## Decision

1. **An owner takes everything the shop has here in one zip**, at any time, also when the account has run out. Each table comes twice: as CSV for a spreadsheet, and as JSON, exactly as it is.
2. **The file is made while it is sent and kept nowhere.** AC-ADMIN-007 speaks of a job and a signed address. A file that waits on the server is one more place where customers' phone numbers can be lost, and has to be cleared away. 100,000 bills took 75 seconds.
3. **One view of the database for all tables**, read only, so that a bill and its lines belong together. The list of rows comes last: without it the download broke off.
4. **A ticket opens one download**, once and within two minutes. It is sent in the body of a form and not in an address, so that no log has it; only a hash is kept. Each request is in the audit log, and the page shows the last five.
5. **What stays here**: PIN hashes, hashes of sign-in codes, device keys and the secrets of links.
6. **No table is forgotten**: a test holds the list against the database. A new table has to be put in, or named with a reason.
7. **Text that a spreadsheet would take for a formula** gets a ' before it in the CSV. A customer's name must not run on the owner's computer.
8. **Owners only.** One download at a time for a shop, two at a time for the server, thirty minutes at the most.

## What is left

- No way to bring such a file in again; it is there to be taken away.
- Above four gigabytes the download breaks off.
- Messages of counters that were refused go along whole; one of them may name a customer who was erased later.
- The export-only state after an account has ended, and when data is deleted, are open (OD-024).
- Pictures of items will have to go along once there are any.
