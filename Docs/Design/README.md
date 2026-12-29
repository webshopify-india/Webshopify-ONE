# Design

Status: In progress (M04 work started early on 2026-12-29) · Owner: Founder with product designer · Last updated: 2026-12-29

Design lives in two Claude artifacts (private to the owner until shared) with their source files mirrored in this folder, so the repository always holds the current tokens and screens.

| Artifact | Link | Repository copy | State |
| --- | --- | --- | --- |
| Webshopify One Design System | https://claude.ai/artifact/KRQoQH5jEKqCxEWWPtkbu6 | `Docs/Design/design-system/project/` (`tokens.json`, `README.md` brand book, `components/Cover/preview.html`, index) | Release 01012027: two-theme tokens built from the website's brand values, brand book, logo assets (added on the artifact page), cover. Component previews follow at Design Freeze (01042027) |
| One POS — Billing screen | https://claude.ai/artifact/KZcUMGXCxb3yM1CGTFTTNL | `Docs/Design/pos-canvas/project/` (`canvas.json`, `Main.dc.html`) | Interactive R1 concept: quick keys, bill lines, GST document title, dark total panel, payment modes, number pad, Tamil/English switch, offline pill. Design system installed |

## How the two fit

- The design system is the single source of colours, type, spacing and rules. Tokens: `brand-600` teal primary, `surface-dark` total panel, `amber-600` offline, `red-600` destructive only; type `Inter` + `Noto Sans Tamil` + `JetBrains Mono`; 4px grid; `radius-md` 10px; 44/56px targets.
- Screens are built on the canvas from those tokens. Each screen is one artboard; working controls are marked interactive so they can be tried in Play.
- Changes go to the artifact first (so the owner sees them), then the files are mirrored here in the same commit.

## From tokens to code (since WSO-022, 2026-12-29)

- `node scripts/design/build-tokens.mjs` compiles `design-system/project/tokens.json` into `libs/shared/ui/src/styles/tokens.css`: CSS custom properties per theme (`:root`/`[data-theme="light"]`, `[data-theme="dark"]`), spacing, radius, size and font-family variables, and one class per type style. The generated file is committed; rerun the script after mirroring a new `tokens.json`.
- `libs/shared/ui/src/styles/base.scss` holds the shared base styles built on those variables (reset, buttons, fields, cards, banners, pills, tables, focus ring, reduced motion). Applications import both from their global stylesheet.
- The admin web shell (`apps/admin-web`) is the first application on the tokens: sign-in, shop setup, dashboard, billing counters. Tamil and English are equals: the first visit follows the browser's language, the toggle is one tap away on every screen, and the choice is kept on the device and the account. Screens render in Chromium during the end-to-end suite in both languages; reference captures are kept in `Docs/Design/screens/admin/` (`*-ta.png`, `*-en.png`).
- The entry site (WSO-028) uses the same tokens with its own stylesheet, `libs/shared/ui/src/styles/public.scss`: a bordered header, a text hero, bands separated by rules, cards only where items are parallel (what works today, plans), a plain list for what is in development, and one dark panel per page for the closing call to action. No gradients, no illustrations, no motion. On a phone the header drops its button because every public page opens with its own. Captures `00-introduction-*`, `00-introduction-mobile-*`, `00-plans-*`, `01-start-*`, `11-read-only-*`, `12-test-payment-*`, `13-plan-*` and `14-plans-with-price-*` sit beside the application's.

## Planned artboards (M04 scope, `Docs/Plan/milestones.json`)

| Area | Artboards | Status |
| --- | --- | --- |
| POS | Billing (done as concept), payment and change, hold and resume, returns, shift open and close, offline and attention queue, settings and printer test | 1 of 7 |
| Admin | Dashboard, products and import, inventory and labels, purchases, customers and kadan, GST reports, settings and users | 0 of 7 |
| Onboarding | Signup, business setup, product import, printer wizard, domain connect | 0 of 5 |
| Sites | Grocery, general retail and restaurant templates at phone and desktop widths | 0 of 3 |
| Owner PWA | Today, low stock, kadan, online orders | 0 of 4 |
| Research | Usability test plan and findings (five shop owners) | Not started |

## Principles (from the design system README)

1. Speed at the counter: keyboard first, mouse optional.
2. Tamil and English are equals: no truncation, no uppercase, taller line height.
3. Numbers are the hero: tabular numerals, Indian grouping.
4. Offline is normal: amber state, never red error.
5. Progressive disclosure by density preset.
6. Borders carry structure; shadows only for floating layers.
7. Evidence, not decoration: no gradients or stock imagery in the UI (the logo's gradient is the one exception, used only as the mark).
