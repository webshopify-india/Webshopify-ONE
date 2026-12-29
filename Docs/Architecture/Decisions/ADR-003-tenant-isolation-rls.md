# ADR-003 — Tenant isolation with a shared database and row-level security

Status: Proposed (approve at G07) · Date: 2026-12-29 · Deciders: Founder

## Context

Thousands of small organisations paying a few hundred rupees a month must share infrastructure, yet no organisation may ever see another's data. Options: database per tenant, schema per tenant, shared schema with application filtering, shared schema with PostgreSQL row-level security.

## Decision

Shared database and shared schema with an `org_id` column on every tenant table and **PostgreSQL row-level security enforced for the application role**. The application sets the tenant context per transaction; migrations run as a separate owner role; an isolation test suite in CI attempts cross-tenant access on every table and route. The shard key is `org_id`, so a large tenant can be moved to a dedicated database later without code changes.

## Alternatives

- Database per tenant: too costly and operationally heavy at the price point; cross-tenant operations harder.
- Schema per tenant: migration time grows with tenant count; tooling support is weak.
- Application filtering only: a single missed predicate leaks data; unacceptable for money and personal data.

## Consequences

- Every query runs inside a transaction with `SET LOCAL app.org_id`; a wrapper makes it impossible to query without context except in marked platform paths.
- Indexes lead with `org_id`.
- RLS predicates add small overhead; measured in M05 and accepted.
- Support staff access to tenant data goes through break-glass paths that are audited.
