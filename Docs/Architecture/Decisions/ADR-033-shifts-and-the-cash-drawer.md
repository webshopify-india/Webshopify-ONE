# ADR-033 — Shifts: what should be in the drawer, and what was

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-056 · Feature: F-POS-012 · Acceptance: AC-POS-012; AC-POS-007 and AC-PAY-001 as far as the shift report goes

## Decision

1. **A shift belongs to a counter and its drawer**, not to a person: several cashiers may bill in one. Each bill says who made it (ADR-032); the shift says who opened and who closed it. One shift is open at a time.
2. **Expected cash = opening cash + cash from bills + money put in − money taken out.** From a bill only its own part counts, not the change that went back. Money put in or taken out needs a reason in words and stays written.
3. **The cashier counts first.** Only then does the counter say what it expected. A difference needs a reason, or another count. What was counted first is kept and shown to the owner, as a later count may have been made to fit.
4. **A closed shift is final**, on the counter and in the cloud, like a bill. Report and message to the cloud are written in one step; the message goes after the shift's bills, once, and into the second copy (ADR-028).
5. **Bills without a shift are possible unless the owner forbids them** (`counter.shift_required`, off at first). A shop where the owner alone bills needs no shift. Where shifts are used, the owner is told how many bills of the day belong to none, and how much cash that is.
6. **The owner sees** each closed shift on the Bills page and today's on the first page. The cloud takes the counter's figures as they are if they add up, and shows how many of the shift's bills have arrived.
7. **F6 opens the drawer's page** when no bill is on the screen; with a bill it is cash, as before.

## What is left

- An open shift is not in the cloud. If the PC is lost before it is closed, its bills are safe as always, but opening cash and money moved by hand are lost with it.
- Taking money out needs no manager. It is written with name and reason.
- The shift report is not printed yet.
- A shift is shown on the day it was closed; bills count for their own day.
- A counter with shifts needs a cloud that knows them: the cloud is released first, then the installer.
