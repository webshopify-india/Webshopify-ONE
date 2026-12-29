# Design

Status: Placeholder until M04 · Owner: Product designer with Founder · Last updated: 2026-12-29

This folder will hold the UI/UX sources and exports produced in M04 (2027-03-01 to 2027-03-31) and approved at G09.

## Expected contents

| Path | Content |
| --- | --- |
| `Webshopify-One-Master.figcraft` | Master design file: tokens, components, screens |
| `Tokens/` | Design tokens exported as JSON (colour, typography including Tamil-capable fonts, spacing, density presets for POS) |
| `POS/` | Billing, payments, hold and resume, returns, shift, offline state, settings; keyboard map |
| `Admin/` | Dashboard, inventory, purchases, customers and kadan, reports, settings |
| `Onboarding/` | Signup, business setup, product import, printer setup wizard, domain connect |
| `Sites/` | Three website templates (grocery, general retail, restaurant placeholder) at mobile and desktop widths |
| `Owner-App/` | Owner dashboard as installable PWA |
| `Research/` | Usability test plan, consent template, anonymised findings from five shop owners |

## Design principles (to be refined in M04)

1. Speed at the counter: keyboard first, every billing action reachable without the mouse, large hit targets for touch.
2. Tamil and English are equals: typography chosen for Tamil legibility at small sizes; no truncation of Tamil strings.
3. Offline is a normal state, shown calmly, never as an error.
4. Numbers are the hero: totals, stock and kadan outstanding are readable from two metres.
5. Progressive disclosure: a maligai kadai sees three things; a supermarket can open thirty.
6. Accessibility: contrast, focus states, labels and reduced motion are requirements, not polish.
