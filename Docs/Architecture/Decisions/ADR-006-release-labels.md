# ADR-006 — Release labels in DDMMYYYY with CalVer build versions

Status: Accepted (owner decision OD-002, 2026-12-29) · Date: 2026-12-29 · Deciders: Founder

## Context

The owner set the public release label format to `DDMMYYYY`, starting with `01012027`. Installers, packages and the POS auto-updater need versions that compare correctly, and `DDMMYYYY` does not sort lexicographically across years.

## Decision

- Public release label: `DDMMYYYY` (the planned ship date), first label `01012027`.
- Git tag: `v` + label.
- Build and package version: CalVer `YYYY.MM.DD` for the same date (`2027.1.1`), valid for semantic-version tooling and correctly ordered.
- One release per channel per day; an emergency fix ships the next day under the next day's label.
- API versions (`v1`, `v2`) are independent of dates.

## Consequences

- Release notes, support and marketing use the label; build systems use the CalVer version; both appear in the application's About screen.
- Labels are fixed when planned; a slip inside the release window keeps the label and states the actual date in the notes.
