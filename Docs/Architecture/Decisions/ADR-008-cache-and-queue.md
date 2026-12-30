# ADR-008 — Cache and queue: Valkey with BullMQ

Status: Accepted (OD-019 start of development, 2026-12-29); reviewed at G07 · Date: 2026-12-29 · Deciders: Founder

## Context

The platform needs a cache (hostname-to-site lookups, sessions, rate limits) and a job queue (sync post-processing, report materialisation, notifications, website publishing). The verified facts on 2026-12-29 (`Docs/Architecture/Technology-Stack.md`):

- **Redis 8.12.2** is tri-licensed (RSALv2, SSPLv1, AGPLv3); the AGPLv3 option is OSI-approved and acceptable for an internal, unmodified dependency.
- **Valkey 9.2.2** is BSD-3-Clause, protocol-compatible with Redis, and offered as a managed service by several providers.
- **BullMQ 6.9.x** (6.0 on 2026-07-30) has pluggable backends: Redis (through `ioredis`) and PostgreSQL.

## Decision

- **Valkey 9.2.x** is the default cache and queue store, self-hosted in the Compose stack or managed where the provider offers it.
- **BullMQ 6** runs on the Redis backend through `ioredis` 6.2.x against Valkey; job schedulers replace repeatable jobs; queues are per tenant-fair worker groups as described in `Docs/Architecture/System-Architecture.md` §7.
- **Redis 8.x** under AGPLv3 is acceptable in place of Valkey where a managed Valkey is unavailable; no code changes are expected because the protocol is shared.
- **BullMQ's PostgreSQL backend** is the fallback for the smallest single-node deployment (local, demo, or a pilot box) where running a second store is not worth it; its maturity has not been assessed and it is not used in production until it is.

## Consequences

- Infrastructure templates provision Valkey by default with Redis as a documented swap.
- The queue abstraction in `libs/platform/jobs` hides the backend; the PostgreSQL backend is enabled by configuration only.
- Re-check at G07: provider availability of managed Valkey in the chosen India region (OD-008) and the state of the PostgreSQL backend.
