# Runbook: Database backup and restore

Status: In force for development and CI since 2026-12-29 (WSO-023), and in the tile on the company's server since 2026-12-30 (WSO-030, ADR-013) · Owner: Founder

## What exists

| Piece | Where | What it does |
| --- | --- | --- |
| Backup | `node scripts/db/backup.mjs` | `pg_dump` custom format (compressed) of the platform database, encrypted with AES-256 (openssl, PBKDF2) when `BACKUP_PASSPHRASE` is set, written to `BACKUP_DIR/<db>-<UTC stamp>.dump[.enc]` with a `.sha256` manifest. Prints one JSON line. Optional `BACKUP_UPLOAD_CMD` runs after the file is written (`$FILE` is the path). |
| Restore drill | `node scripts/db/restore-drill.mjs [file] [--keep]` | Checks the manifest, creates `<db>_drill_<stamp>`, decrypts and `pg_restore`s into it, compares every table of the application, in every schema, with the live database (row count and an order-independent checksum; since WSO-038 this covers the catalogue, stock, purchases and whatever a later migration adds, not only `core`), drops the scratch database, prints a JSON report; exit 1 on any mismatch. |
| CI | `.github/workflows/ci.yml`, step "Backup and restore drill" | Runs both on every push against the migrated service database, so a change that breaks restore fails the build. |
| Settings | `.env.example` | `BACKUP_DIR`, `BACKUP_PASSPHRASE`, `BACKUP_EXEC_PREFIX`, `BACKUP_TOOL_DATABASE_URL`, `BACKUP_UPLOAD_CMD`. |

The client tools (`pg_dump`, `pg_restore`) must match the server's major version. In development they run inside the database container (`BACKUP_EXEC_PREFIX="docker exec -i wso-postgres"`), with `BACKUP_TOOL_DATABASE_URL` as the address seen from there.

## In the tile on the company's server

The tile's `backup` service (`scripts/db/backup-loop.mjs`) runs the two scripts above by itself, with the database's own tools:

| What | When | Where |
| --- | --- | --- |
| Encrypted backup | Once a day; the first one minutes after the tile starts | `/DATA/AppData/webshopify-one/backups` on the server (`WSO_BACKUP_DIR`), a different disk from Docker's |
| Removal of old backups | After each backup | Older than 14 days (`WSO_BACKUP_KEEP_DAYS`); the newest three are always kept |
| Restore drill | Once a week (`WSO_BACKUP_DRILL_EVERY_DAYS`) | A scratch database in the same PostgreSQL, dropped afterwards |
| State | After each step | `status.json` in the backup folder; the service turns unhealthy when a backup is late or failed, or a drill failed |

The passphrase is `WSO_BACKUP_PASSPHRASE` in the tile's settings file; keep a copy in the password manager. Commands for a backup or a drill on demand are in `Deployment.md`.

Not arranged yet: a copy off the server (OD-028). Until then the daily backup protects against a mistake and against the loss of Docker's disk, not against the loss of the server.

## Targets (System-Architecture §recovery)

| Target | R1 value | Covered by |
| --- | --- | --- |
| RPO | 15 minutes | WAL archiving to object storage on rented machines (planned for general availability). On the company's server the daily backup is the floor: up to 24 hours can be lost |
| RTO | 4 hours | Restore drill measured locally at under one second for the current data size; re-measure with pilot data |
| Drill cadence | M05 and M11, then quarterly (Security-Architecture §12) | This runbook; results go in `Docs/Project/TEST_LOG.md` |

## Daily operation (staging and production, once hosted)

1. On the company's server the tile's `backup` service does this (see above). On rented machines: schedule `backup.mjs` daily at 02:30 IST with `BACKUP_UPLOAD_CMD` copying to the backup bucket (object lock or versioning on; 30 days daily, 12 months monthly).
2. Keep `BACKUP_PASSPHRASE` in the secret store only, never in the repository or the image; rotate yearly and keep the old passphrase until the dumps made with it have expired.
3. Alert when a day passes without a new object in the bucket (uptime and alerting provider: OD-021).

## Restore for real (data loss or corruption)

1. Declare the incident; stop writers (scale `api` and `worker` to zero) so the restore target does not drift.
2. Pick the dump: the newest `.dump.enc` before the damage; verify its `.sha256`.
3. Run the drill against it first (`restore-drill.mjs <file> --keep`): it proves the dump restores and leaves the scratch database for inspection.
4. Point the application at the scratch database (rename databases or switch `DATABASE_URL`), run `node scripts/db/migrate.mjs --status` to confirm the schema version, start one `api` instance, check `/api/v1/health/ready`.
5. Reconcile: terminals replay unsynced bills from their local queues (Offline-Sync-Architecture); announce the recovery point to affected shops.
6. Record what happened in `Docs/Project/ISSUES.md` and the drill timing in `TEST_LOG.md`.

## Known limits

- Row-level security is forced on tenant tables, so the comparison step needs a role that bypasses it (the superuser owner in development and CI). On a hosted cluster create a `wso_drill` role with `BYPASSRLS` for the drill only.
- The drill restores into the same cluster. A full disaster drill (new cluster from object storage, including WAL replay) is scheduled with the staging environment (M05 exit for hosting, M11 before beta).
- `openssl enc` gives confidentiality; integrity comes from the sha256 manifest stored next to the dump and, in the bucket, from object versioning. Moving to `age` with a recipients file is noted for when the host image carries it.
