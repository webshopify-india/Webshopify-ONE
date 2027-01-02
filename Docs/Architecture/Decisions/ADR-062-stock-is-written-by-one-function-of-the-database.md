# ADR-062 — Stock is written by one function of the database

Status: Proposed; built, and merged only on the owner's word · Date: 2027-01-02 · Deciders: engineering; Founder to decide · Task: WSO-085, first of seven steps · `Docs/Plan/Rust-Last-Step.md` · Builds on ADR-017, ADR-041 and ADR-059

## Context

Entries by hand, counts, transfers, purchases, bills and returns all change stock through one function of the API. They are to move to Rust one after another. While they do, both languages have to change stock in exactly the same way.

## Decision

1. **`inventory.post` writes the ledger row, the on-hand and the batch**, and **`inventory.hold`** holds on-hand figures for whoever decides on them. They are functions of PostgreSQL (migration 0037). The API calls them now; Rust calls the same ones later.
2. **They run with the rights of whoever calls.** The fences between shops hold inside them as outside.
3. **They ask that the place belongs to the branch and both, with the item, to this shop.** Until now only the API saw to that; the database asked no more than whether the place was there, in whichever shop. Nobody could use this from outside.
4. **Nothing else changes**: who may enter what, the block on negative stock, and which batch goods come from stay where they are.

## What speaks against it

Rules in the database are changed by a migration and not by a release, and are harder to take back. So only what has to be the same for both languages is there.

## Measured

Twice 10,000 movements written the old way and the new way to two shops alike: ledger, on-hand and batches the same in every row. 240 entries at once, each holding six items in another order: none lost, none blocked for good. A movement took 1.31 ms before and 0.86 now, as it is one question to the database instead of three.

## Going back

The migration adds two functions and touches no table. A release from before works beside them.
