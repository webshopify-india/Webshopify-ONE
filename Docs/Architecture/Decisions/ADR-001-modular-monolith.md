# ADR-001 — Modular monolith on NestJS and PostgreSQL

Status: Proposed (approve at G07) · Date: 2026-12-29 · Deciders: Founder

## Context

Webshopify One must serve retail, restaurant and hotel operations from one platform, be built by a small team, run at a low cost per tenant, and keep the option to scale individual parts later. The December 2026 draft proposed a modular monolith; alternatives considered were microservices from the start and building on an existing open-source ERP.

## Decision

Build a **modular monolith**: one NestJS application (API plus worker processes from the same codebase) with strictly separated domain modules (own PostgreSQL schema, own routes, own events), communicating through service interfaces and domain events via a transactional outbox. One PostgreSQL database per environment. Angular for the web applications and the POS user interface. TypeScript across the stack.

## Alternatives

| Option | Why not now |
| --- | --- |
| Microservices | Distributed transactions, service discovery, observability and deployment complexity are not justified before load and team size demand them; the modular design keeps extraction possible |
| ERPNext (Frappe, Python) or Odoo as the base | Mature POS, GST and HRMS exist, which is attractive, but: different stack from the team's strength (Angular, NestJS); offline Windows POS with Tamil raster printing and per-terminal invoice series would require deep customisation; licensing and upgrade paths constrain a commercial SaaS; multi-tenant SaaS operation of these systems at ₹299 per tenant is costly. Revisit if R1 velocity disappoints; record the evaluation in Competitor-Analysis |
| Serverless functions | Long-running sync, printing and report jobs fit poorly; cold starts; cost unpredictability |

## Consequences

- Nx module boundary rules enforce that modules do not import each other's internals.
- Every write that other modules care about emits an event through the outbox in the same transaction.
- Extraction of a module later is a deployment change, not a rewrite.
- A single deployable keeps operations simple for a small team; horizontal scale is by running more API and worker instances.
