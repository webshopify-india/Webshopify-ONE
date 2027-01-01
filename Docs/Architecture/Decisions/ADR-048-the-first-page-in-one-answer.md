# ADR-048 — The first page in one answer

Status: Accepted · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-072 · Features: F-ANA-001, F-ANA-002 · Acceptance: AC-ANA-001

## Decision

1. **One question, `GET /dashboard`**, answers today's sales, how they were paid, the five items that sold for most, what runs out, and the kadan that is owed. The page asked four times before and was sent whole lists only to count them. Now it is under two kilobytes, however big the shop is.
2. **Worked out from the documents each time.** Nothing is summed up beforehand that could differ from the pages behind it; a test holds the figures against those pages.
3. **Each role gets its part.** Who may not see takings or kadan is sent none; the page leaves the card out.
4. **The best items are less what came back**; the takings are not, and what was given back stands beside them, as on the page Bills.
5. **Last week is compared up to the same time of day.** A morning against a whole day would always look bad.
6. **It follows by itself** once a minute while somebody looks at it, and at once when they come back to it. If that fails, the old figures stay, with their time.
7. **A counter not heard of for 15 minutes is named**: what it sold since is not in the figures.
8. **The first page's code is fetched while the server is still asked who this is.**

## What is left

- Online orders: there is no online store yet. The card says so.
- The first steps go away with the first bill, for good.
- Measured with a slowed-down browser on a developer's PC, not with a phone in a hand.
- Kadan is that of the whole shop, also when one branch is chosen.
