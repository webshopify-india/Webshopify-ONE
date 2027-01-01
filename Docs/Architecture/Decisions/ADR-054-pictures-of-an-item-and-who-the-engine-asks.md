# ADR-054 — Pictures of an item, and how the engine knows who somebody is

Status: Accepted · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-078 · Builds on ADR-051, ADR-052 and ADR-053 · Features: F-SITES-008

## Decision

1. **Up to five pictures for an item, in an order.** The first stands on the shop's list, as before. A touch on it opens a page of the item's own, with all its pictures large, its price, and a button to ask about it by WhatsApp.
2. **In Rust**, in the engine: adding, taking away, putting first, and the page. The API no longer changes pictures of items; the shop's own picture stays with it.
3. **The engine asks the API who somebody is.** It passes on the cookie or the token, the chosen shop and the request's id, and nothing else, and gets back the shop and the person, or the API's own refusal. Signing in, roles and read-only accounts are decided in one place. The question, `/may`, tells a caller only about themselves, so it does no harm that it can be asked from outside.
4. **What an item's page says comes from the API too**: its name, its price as written on the list, and whether it may be shown at all (ADR-050). The engine puts it on the page. So none of these rules exists twice.
5. **If the API is away**, the engine says so and changes nothing.
6. **An item's page is named by one of its pictures**, as its own number is nobody's business. It changes when that picture goes; search engines are asked to leave these pages out.

## Consequences

- Each change of a picture costs one more question inside the tile, some milliseconds.
- Point 4 of ADR-052 is proven with this: the next feature for shop owners signs in the same way.
- The picture program is in two images now, the API's and the engine's.
- On the company's server the Rust builds take two processors at most, as other people work there.

## What is left

- Addresses of items that stay, so that search engines can list them.
- Pictures taken before this release have no large size; they stay small on the item's page until they are sent again.
