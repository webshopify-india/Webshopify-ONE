# ADR-004 — Offline-first POS with local SQLite, immutable documents and an idempotent outbox

Status: Proposed (approve at G07) · Date: 2026-12-29 · Deciders: Founder

## Context

Shops lose internet and power regularly. Billing must continue for days and reconcile exactly with the cloud. GST requires consecutive, unique invoice numbers per series within a financial year, up to sixteen characters, with multiple series allowed.

## Decision

1. The POS keeps a full local **SQLite** database (WAL, full sync on document commits) with replicated reference data and locally authored documents.
2. **Documents are immutable**; corrections are new documents referencing the original.
3. Every entity is keyed by a **ULID generated where it is created**; every pushed event carries an **idempotency key**; the cloud records applied keys and returns `duplicate` on replay.
4. **Invoice numbers are allocated locally** from a **per-terminal, per-document-type series** registered by the cloud, giving consecutive numbers offline and uniqueness across terminals.
5. Reference data flows cloud to terminal through a per-organisation **change log** with cursors; documents flow terminal to cloud through an ordered **outbox**.
6. Conflicts are avoided by design; the only cross-channel exceptions (price variance, negative stock, unverified UPI) are reported, never silently merged.

Full design: `Docs/Architecture/Offline-Sync-Architecture.md`.

## Alternatives

- Cloud-first POS with a small offline cache: fails the seven-day requirement and the number-uniqueness requirement.
- Generic sync frameworks (CRDT-based or replication products): evaluated in M01; useful for reference data replication, but document numbering, GST rules and the immutable-document model are domain logic that the platform must own regardless. A framework may be adopted for the pull side if it passes the benchmark and licensing review.
- Cloud-allocated number blocks: adds a dependency on the cloud when a terminal is newly installed offline and complicates financial-year rollover; per-terminal series is simpler and compliant.

## Consequences

- The cloud must accept client-generated identifiers and numbers and validate rather than assign.
- Multi-counter shops in R1.1 add stock allocation, not a new sync model.
- The failure-scenario table in the design document becomes a test suite that gates G07 and every release.
