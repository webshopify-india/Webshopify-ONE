# ADR-046 — The tile mends itself by fixed rules

Status: Accepted · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-070 · Related: ADR-013, OD-021

## The question

The owner asked whether an AI agent (Hermes Agent) could repair the live site by itself. The rules below were proposed instead, and the owner said to go on.

## Decision

1. **A program that hangs is ended and started again.** Docker starts a program again that has ended, and leaves one alone that no longer answers. The health check of the API and of the web server now ends its own program after a minute without any answer, three looks or more; Docker does the rest. No container gets the Docker socket, which would be power over the whole server.
2. **An answer of any kind counts.** An API that says "the database is away" is not started again. That would help nobody, and hide the cause.
3. **The database is never started again by a rule**, nor is the gateway. A person looks.
4. **A release that does not become healthy, or fails its checks, goes back by itself** to the version before. Not if it has changed the database: whether the earlier version can live with that is for a person to say. Nor if the earlier version was not healthy, or its images are gone. A release taken back still counts as failed. A failed item of the security baseline is reported and does not take the tile back.
5. **A watcher tells a phone.** `scripts/deploy/watch.mjs` looks at the five services, the public address and the room on the disks. It tells a problem at the second look, once, again every twelve hours, and when it is over; a restart at once. It only reads. A message names services and never a shop or a person.
6. **No AI agent has access to the live server.** An AI may later read logs without personal details and propose; a person decides.

## Why no agent

- Repair by an agent means that a program whose next step nobody can foretell runs commands beside the bills of every shop.
- Hermes Agent refuses dangerous commands by default when nobody is there to approve them ([its page on security](https://hermes-agent.nousresearch.com/docs/security/), read 2027-01-01). Unattended repair would mean switching that off.
- Its [published advisories](https://github.com/NousResearch/hermes-agent/security/advisories) of December 2026 name several rated high, among them ways to run commands from outside (read 2027-01-01).

## What is left

- The watcher runs on the server it watches: it cannot say that the server itself is down. Something outside has to (OD-021).
- Nobody is told anything until the owner has made a Telegram bot and the server's timer is set up (OD-035).
- Most releases bring a change of the database. Those are not taken back by themselves.
- A gateway that hangs is reported, not mended.
