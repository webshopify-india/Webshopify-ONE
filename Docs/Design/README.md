# Design

Status: In progress (M04 work started early on 2026-12-29) · Owner: Founder with product designer · Last updated: 2026-12-30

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
- The admin web shell (`apps/admin-web`) is the first application on the tokens: sign-in, shop setup, dashboard, billing counters. Tamil and English are equals: the first visit follows the browser's language, the toggle is one tap away on every screen, and the choice is kept on the device and the account. Screens render in Chromium during the end-to-end suite in both languages; reference captures are kept in `Docs/Design/screens/admin/` (`*-ta.png`, `*-en.png`). A list is laid out for the longer of the two languages: at 1280 pixels across, the width of many shop PCs, a row's name and its buttons must both be on screen without scrolling sideways, in Tamil as in English. Columns a row can do without step aside first (`hide-md` below 1536 pixels, `hide-sm` below 761), and the browser suite measures it on the product, stock and expiry lists (WSO-039).
- One shop, several branches (WSO-043, ADR-019): the branch being worked in is chosen in the top bar, beside the shop's name, and only by a person who works at more than one open branch. Every screen about stock, counts, purchases and counters then carries one line that names the branch (`ws-branch-line`); a count or a purchase bill names the branch it belongs to. A shop with one branch sees neither: its screens are as they were. Reference captures `27` to `30` show the Branches page, the form with a refused field, the stock of a second branch and the question asked before a branch is closed. The list of branches is measured at 1280 pixels in Tamil like the other lists; the first measurement failed by 11 pixels and the counters column now steps aside below 1536.
- A document that is printed leaves the application behind (WSO-041): the frame, the menu and every button are marked `no-print`, what belongs on paper only (a challan's heading, the line for a signature) is `only-print`, and a printed table shows the columns a narrow screen hides. The transfer between branches is the first such document; reference captures `31` to `34` show the form to send stock, a transfer on its way, a transfer received one short, and the challan as it prints (`34`, taken with the browser set to print).
- A label is drawn in millimetres (WSO-042, ADR-021): 50 × 25 and 50 × 38 mm, the name in Tamil, English or both, the barcode with its quiet zones at 0.375 mm a module, and the price. In the stylesheet a printed label is a `ws-sticker`, because `ws-label` is the label of a form field. Tamil pages give every element a taller line; a label has no room for that, so each line of a label sets its own line height, and a name too long ends in an ellipsis without being cut above or below. When a page holds labels, only the labels print, each a page of its own size. The browser suite checks, on every label it makes, that no part reaches past the edge or lies over another, and reads every barcode back with a decoder. Reference captures `35` to `40`: the Labels page with item labels, the same as it prints, the shop's barcode settings, a weighed label, and one label of each kind as a printer of 203 dots to the inch would get it (`39`, `40`).
- A label with a QR code (WSO-046, ADR-022) has the code on the left and the words beside it, because the code is square: the name may take two lines there, with a little room above and below so that Tamil signs stay whole, and the detail and the price stand at the foot, to the right. One module is 0.5 mm. Under the choice the page says in one sentence what each code is good for. Reference captures `41` (the page with QR item labels) and `42` (a weighed label with its QR code, as a printer would get it). A label that names a batch (WSO-047) has one more line under the names, the expiry date first and the batch number after it, so that a long batch number never pushes the date off the label; the row says word for word what the QR code holds (`43`, `44`).
- The pack label (WSO-044, ADR-023) is a column of declarations and nothing else: the name in bold, the item's Tamil name under it, then one declaration a line in English capitals, in the order a buyer reads them (quantity, price, unit price, dates, who made it, who packed it, where to complain), with a code at the foot if one is chosen. The letters are as high as the law asks for the size of the pack and a tenth over; the symbol of a unit is drawn larger so that its lowest letter is as high as the capitals. The net quantity stands apart from every other line, by the height of its numerals and more, because the law keeps print away from it. Where a code is chosen, the page says in words what a scan of the label will tell the counter. The page asks for the shop's own declarations first and once, says at the top what the label is not, and shows a label that holds more than its paper while refusing to print it, so that the person sees why (`45` the page, `46` the label as printed, `47` the shop's declarations refused part by part, `48` a label with a QR code and what a scan of it says).
- The entry site follows the main website's look since 2026-12-30 (OD-027, WSO-031), replacing the plain light layout of WSO-028. `libs/shared/ui/src/styles/public.scss` applies the Webshopify India identity of `www.webshopify.in` inside `.entry` (the public pages, sign-in and shop set-up): background `#05070d`, mint `#64f5d1` for actions and labels, a violet glow, Barlow for Latin text and Noto Sans Tamil for Tamil, pill-shaped buttons and navigation, monospace labels above headings, thin glass panels, a sticky header that gains a background when the page moves, and a menu on narrow screens. It works by re-pointing the product's own tokens, so buttons, fields and banners are the shared ones. The application under `/app` keeps the product design system. Values were read from the main website's stylesheet (`app/src/styles.scss` in its repository) on 2026-12-30; reference captures of that site are kept in `Docs/Design/reference/` on the owner's machine and are not published.
- Tamil in that identity: labels are not upper-cased or letter-spaced (Tamil has no capitals), headings are a step smaller with taller lines, and highlighted words get room above and below for vowel signs.
- The picture in the hero is a real screen of the product with sample data: the browser suite saves the Products page in each language and `node scripts/design/entry-screens.mjs` turns it into `apps/admin-web/public/screens/products-<lang>.webp`. Run it again when that page changes its look. The picture shown when a link is shared is drawn by `node scripts/design/share-image.mjs` from the dictionary's words.
- Fonts are served by the product itself (`libs/shared/ui/src/styles/fonts.scss`, the `@fontsource` packages): no request leaves the site for a font.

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
