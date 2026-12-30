# ADR-009 — Observability and backups baseline before hosting is chosen

Status: Accepted (WSO-023, 2026-12-29); reviewed when hosting is decided (OD-008) and at G08 · Date: 2026-12-29 · Deciders: Founder

## Context

M05 promises structured logs, traces, error tracking, uptime checks and automated encrypted backups with a restore test (`Docs/Plan/milestones.json`, M05 deliverables). Hosting (OD-008), the gateway (OD-009) and the error-tracking and uptime providers (OD-021) are undecided, so anything that depends on a provider cannot be configured honestly yet. Operating a shop's billing without logs that name the tenant and without a proven restore is not acceptable even in development: the first pilot data will arrive before those decisions.

## Decision

1. **Logs are JSON lines from the process's own logger** (Fastify's pino in `api`; the worker follows the same shape when it gets real work). Every request produces one completion line with `requestId`, `service`, `version` and, once the caller is known, `principal`, `orgId`, `userId`, `terminalId`. Nest's logger is routed through the same instance so there is one stream. Credentials (`authorization`, `cookie`, `set-cookie`) are redacted at the logger, not at call sites. Log shipping is the host's job (stdout → collector), so no agent or SDK is added now.
2. **Request ids are first-class.** A caller's `x-request-id` is kept when it is printable and bounded (8–128 characters of `[A-Za-z0-9._:-]`), otherwise replaced by a UUID; the id is returned on every response and included in every error body, so support can correlate a shop's complaint with the exact request.
3. **Errors are uniform.** A global filter answers every error as JSON with `requestId`; 4xx keep their body, 5xx answer without internal detail and are logged with the stack on the request logger. Error tracking as a service (grouping, alerting) waits for OD-021; when it comes, it hooks the same filter.
4. **Health is two endpoints.** `/health` (liveness: version, uptime) and `/health/ready` (database round-trip time and pool counters). Uptime checks and alerting are provider work (OD-021).
5. **Backups start with encrypted logical dumps and a drill that proves them.** `scripts/db/backup.mjs` makes a compressed `pg_dump` encrypted with AES-256 (openssl, PBKDF2, passphrase from the secret store) plus a sha256 manifest; `scripts/db/restore-drill.mjs` restores into a scratch database and compares every table by count and checksum (at first only the `core` tables; every application table in every schema since WSO-038, ISS-038). Both run in CI on every push. Point-in-time recovery (WAL archiving, RPO 15 minutes) is configured on the chosen host; the daily dump stays as the floor and the drill stays as the proof. Runbook: `Docs/Operations/Runbooks/Backup-and-Restore.md`.
6. **Traces are deferred, not dropped.** OpenTelemetry instrumentation of `api` and `worker` is added when there is a collector to send to (hosting decision); the request id already gives per-request correlation across logs.

## Consequences

- Developers read logs with any JSON-aware tool (`jq`, or `pino-pretty` locally); no code depends on a logging vendor.
- A regression in logging, request ids or restore fails CI: the API suite asserts the log shape and redaction, and the drill runs against the CI database.
- Tenant identifiers in logs are identifiers only (no names or phone numbers), in line with Security-Architecture §5; log retention and shipping are set with the host.
- Open: provider choices in OD-021; WAL archiving and the full disaster drill from object storage once staging exists (M05 hosting exit, M11 before beta).
