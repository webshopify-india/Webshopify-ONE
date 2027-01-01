# ADR-052 — New features are built in Rust

Status: Accepted by the owner (OD-036, 2027-01-01); how it is done is proposed here and proven with the first feature · Deciders: Founder · Task: WSO-076

## Context

`Docs/Research/Rust-Assessment.md` recommended Rust for pictures only, as the time of the API goes to the database. The owner has read it and decided that from now on all new features are built in Rust.

## Decision

1. **What a new feature does on the server is written in Rust.** What exists stays in TypeScript until there is a reason of its own to touch it; repairs are made where the fault is.
2. **Three things stay as they are**, as Rust would mean a second copy or no gain:
   - screens in the browser and at the counter: Angular;
   - the arithmetic of bills, GST and stock, which counter, cloud and browser share: one library, in TypeScript;
   - the counter's store, which must not lose a bill (ADR-002, ADR-004).
3. **One program for all new features**, a service of its own in the same tile (ADR-013 stands: one tile, one published port), reached through the gateway. Not one service for each feature.
4. **The same fences**: the application's role in the database, row-level security with the shop set for each transaction, the same sign-in, the same permissions, the same audit log. The service never decides by itself who somebody is.
5. **The same proof**: tests against the real database, advisories of the packages (baseline SB-43), the tile's checks, faults put in.

## What it costs

- Two languages on the server: whoever maintains it has to know both, and some rules stand twice (permissions, the shape of an error).
- One more container, and builds that take longer.
- A new feature that needs the shared arithmetic has to ask the API for it, or stay in TypeScript. That is decided then, and written down.

## First feature: done (WSO-077, ADR-053)

A way for visitors to report a shop's website or a picture on it (ADR-051, what is left): small, new, and needed before the sites are open to everybody. It brought the service, its place in the tile and the fences of the database.

**Not proven yet: point 4's sign-in.** A visitor signs in nowhere, so the service does not know people so far. The first feature for shop owners in Rust has to bring that, and must not write the rules of sign-in a second time.

Written twice so far: which addresses a shop can have, and how a host names a shop. Both tests hold the same examples.
