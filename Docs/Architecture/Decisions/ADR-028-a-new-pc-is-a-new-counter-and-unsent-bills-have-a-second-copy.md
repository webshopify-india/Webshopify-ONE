# ADR-028 — A new PC is a new counter, and bills that have not reached the cloud have a second copy

Status: Accepted · Date: 2026-12-31 · Deciders: engineering; Founder to confirm · Task: WSO-052 · Closes: ISS-078, ISS-081 · Builds on: ADR-026, ADR-027 · Changes: ADR-026 item 8

## Context

A counter's PC breaks down, is stolen, or is given up. The shop wants to go on at once, and no bill may be lost or given a number twice.

ISS-078 had planned that a new PC goes on after the last bill number the cloud knows. That is wrong: the old PC may have printed bills the cloud has not heard of, and the new one would give their numbers to other buyers. Rule 46(b) wants a number to be unique in its year. Several series are allowed.

## Decision

1. **A new PC is a new counter with a series of its own** (K2 after K1). "Replace PC" makes it with the next code no counter of the branch has or had. The old counter works until the new one has joined and is then removed by itself. The pair takes one place in the plan.
2. **A removed counter makes no more bills.** The cloud says so in so many words (`COUNTER_REMOVED`); the counter remembers it, also without a line, and keeps what it has. Any other refusal is shown and stops nothing, since it can be the cloud's mistake. This replaces item 8 of ADR-026.
3. **Bills that wait for the cloud are written a second time** to a place the shop chooses: a USB stick, or a folder on another disk. A bill is added right after it was saved, and the file goes when the cloud has them all. The counter says when it cannot write there, and never waits for it.
4. **Only the cloud can read the file, and only the counter can write it.** It holds names and addresses, and whoever brings it could otherwise add bills of their own. Each line is one message: packed with gzip, sealed with AES-256-GCM under a secret agreed between a key made for that line and the cloud's key (X25519, HKDF-SHA-256 with the line's public key as salt and `wso-rescue-v1.<counter id>` as purpose), and signed with the counter's own key (Ed25519), which the cloud has known since the counter joined. A torn file loses its last line only.
5. **The cloud's key follows from `AUTH_SECRET`.** Nothing new has to be kept. If that secret is changed, copies made before cannot be read any more.
6. **A person brings the file**, on the Bills page: the owner, or a manager for their branches. The bills go the way of all bills, once each, under the counter that made them, also in a read-only account. Who brought how many is in the audit log.
7. **The PC of a removed counter can join again as a new counter**, but not while it holds bills that are neither in the cloud nor in a second copy.

## What this does not cover

- A PC that breaks down without a line **and** without a second place chosen loses what it had not sent. The counter recommends a place and does not insist. Whether it should is a question for the pilot.
- A stick that is stolen with the PC. Then only a line helps.
- Items, prices and settings are not in the file; they come from the cloud.

## Alternatives

- **A nightly copy of the whole store** (`Offline-Sync-Architecture.md` §10). Large, up to a day old, and everything in it but the unsent bills is in the cloud already.
- **A password the owner sets for the file.** Forgotten when it is needed.
- **Let a removed counter still send.** A stolen PC could go on writing bills into the shop.
