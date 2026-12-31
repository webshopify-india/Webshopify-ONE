# ADR-032 — Who stands at the counter: PINs, the lock, and a manager's approval

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-055 · Features: F-POS-004, F-POS-013 · Acceptance: AC-POS-004, AC-POS-013

## Decision

1. **A counter asks for a PIN as soon as one person of its branch has one**, and asks nobody before that. A shop where the owner alone bills needs no PIN. PINs are set on the People page, as before.
2. **The PIN is checked at the counter**, as the shop bills without internet. With its regular question to the cloud the counter gets the names, roles and slow hashes (scrypt) of those who are at work, have a PIN and belong to the branch. They are kept sealed on the disk like the counter's own secret (on Windows: DPAPI). The window gets names and roles only.
3. **Five wrong PINs for one person shut the counter's PIN page for fifteen minutes for everybody**, also over a restart. The count is kept for each person: whoever guesses at the manager's PIN does not begin anew by typing their own. A scanned barcode is no try.
4. **The counter locks itself** when nobody has touched it for `counter.lock_minutes` (1 to 120, 10 at first; the owner sets it on the counters' page), at every start, with Ctrl + L, and when the person was suspended or got a new PIN. The open bill and what was already paid wait as they are.
5. **Each bill says who made it**, and who allowed a larger discount: by name and membership, as the counter knew them. Whoever saves the bill made it. A locked counter saves none, whatever its window says.
6. **More than the owner's limit needs the PIN of a manager or the owner**, each time, also where one of them is at the counter. The approval belongs to that bill, reaches as far as its discounts need (in whole percent, at most 90) and goes aside and back with it. The cloud writes both persons into the audit log.

## What this does not do

- **Short PINs protect against the next person, not against a thief with tools.** A program running as the same Windows user could unseal the hashes, and a PIN of four digits is then found in minutes, one of six in hours. A PIN opens no account and nothing outside the counter.
- **The fifteen minutes go by the PC's clock.** Whoever may change the date of the PC can shorten them. The cashier's Windows user should not be allowed to.
- A change made by the owner (a suspension, a new PIN) reaches a counter with its next question to the cloud between two bills. Without internet it does not come.
- What the counter says about persons is recorded and not checked again in the cloud.
- The receipt does not name the cashier. Setup pages are open to whoever has unlocked the counter.
