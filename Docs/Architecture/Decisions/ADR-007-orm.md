# ADR-007 — ORM: Drizzle with SQL migrations and a tenant-scoped transaction helper

Status: Accepted (OD-019 start of development, 2026-12-29); reviewed at G07 · Date: 2026-12-29 · Deciders: Founder

## Context

The platform needs a TypeScript data layer over PostgreSQL that works with row-level security (ADR-003), multi-schema module boundaries (ADR-001) and plain SQL migrations that can carry policies, partitions and triggers. The verified state of the candidates on 2026-12-29 (`Docs/Architecture/Technology-Stack.md`, `Docs/Research/Raw/A3-technology-platform.md`):

- **Prisma 8.0.1** shipped on 2026-12-22 as a new API: contract files replace `schema.prisma`, queries move to `db.orm`, `prisma contract emit` replaces `prisma generate`, there is no `@prisma/client` package, and only PostgreSQL is generally available. One week old at the time of this decision.
- **Prisma 7.10.1** is mature (Rust-free client, driver adapters, `multiSchema` GA), but its support window after Prisma 8 is not documented, and its row-level-security example extension is marked not for production.
- **Drizzle ORM 0.45.4** with `drizzle-kit` 0.31.11: SQL-first schema in TypeScript, generated SQL migrations that can be edited to add RLS policies, explicit transactions, no code-generation step; 1.0 is at release candidate 6 with migration changes still landing.

## Decision

Use **Drizzle ORM 0.45.x** with **drizzle-kit SQL migrations**.

- Tenant tables are defined per PostgreSQL schema (`core`, `catalog`, `sales`, …) with an `org_id` column; RLS policies, `FORCE ROW LEVEL SECURITY`, partitions and triggers are written in the generated SQL migration files, which are reviewed like code.
- Every tenant query runs inside `withTenant(ctx, fn)`: a transaction that first executes `select set_config('app.org_id', $1, true)` (and `app.user_id`, `app.terminal_id`), then runs `fn(tx)`. The repository layer exposes only `withTenant`-scoped methods; a query without tenant context is impossible outside explicitly marked platform modules.
- The application connects as a role without `BYPASSRLS`; migrations run as the owner role.
- Repository interfaces wrap Drizzle so a later move to Drizzle 1.0 or another ORM changes one layer.

## Alternatives rejected for now

| Option | Why not |
| --- | --- |
| Prisma 8 | Brand-new API and tooling; PostgreSQL-only GA is fine, but a one-week-old ORM under a billing system is an avoidable risk |
| Prisma 7 | Mature, but an unknown support horizon after 8.0 and a documented RLS pattern that Prisma itself marks unfit for production |
| Kysely or raw SQL only | Workable; Drizzle gives the same control with typed schema and migrations for less code |

## Consequences

- Migrations are forward-only SQL files, one per change, with RLS tests in CI (`Docs/Plan/Development-Plan.md` §5).
- The POS uses its own SQLite layer (better-sqlite3) with hand-written SQL; shared types come from `libs/shared/contracts`, not from the server ORM.
- Re-check at G07: if Drizzle 1.0 is generally available and its migration format has settled, plan the upgrade; if not, stay on 0.45.x until it has.
