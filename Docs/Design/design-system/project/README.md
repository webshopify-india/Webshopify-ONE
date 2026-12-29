# Webshopify One Design System

The visual and interaction language of Webshopify One, Webshopify India's business operating system for Indian small businesses: an offline-capable billing counter, inventory and labels, customers and kadan, accounts, a website and online store, in Tamil and English first. This system covers the Windows POS, the admin web app and owner PWA, and the generated customer websites. It inherits the Webshopify brand (teal, deep ink, a red accent, clean editorial type) and adds what a shop counter needs: speed, legibility from a metre away, calm offline states and equal treatment of Tamil and English.

Release: 01012027 (Foundation). Status: tokens, brand book, logo assets and cover; component previews follow in the Design Freeze release (01042027).

## 1. Principles

1. **Speed at the counter.** Every billing action is reachable from the keyboard; the mouse is optional. Primary actions sit where the hand already is. Nothing animates while a cashier types.
2. **Tamil and English are equals.** Every string exists in both. Tamil never truncates, never shrinks to fit, and never appears in letter-spaced or uppercase treatments that only Latin tolerates.
3. **Numbers are the hero.** Totals, stock and kadan balances are the biggest things on a screen, set in tabular numerals with Indian grouping (₹1,24,500.00).
4. **Offline is normal.** Being offline is shown in amber as a state, never in red as an error. Billing never waits for the network.
5. **Progressive disclosure.** A maligai kadai sees three things; a supermarket can open thirty. Density is a setting, not a redesign.
6. **Structure from borders, not shadows.** Hairlines (`border`) separate regions; shadows exist only for floating layers.
7. **Evidence, not decoration.** No gradients, no illustration for its own sake, no stock imagery. The dark high-contrast panel (`surface-dark`) is the one dramatic device, reserved for the total panel and hero bands.

## 2. Language

- Default language per organisation; per-user override. Receipts follow the organisation's receipt language setting (Tamil, English or both).
- Tamil line height is 1.6 or more (`tamil-body` 16/26, `tamil-heading` 22/32) because Tamil glyphs reach higher and lower than Latin.
- Tamil has no capital letters: hierarchy comes from `fontWeight` and size. Never apply `text-transform: uppercase` to a string that may be Tamil.
- Mixed strings (a Tamil name with a Latin code) use the `sans` stack, which falls back to Noto Sans Tamil glyph by glyph.
- Dates are written day month year (29 Dec 2026 / 29 டிச 2026); currency is `₹` followed by the amount with Indian grouping; negative money is shown in `red-600` with a leading minus, never in parentheses.
- Tone: plain, respectful, short. Error messages say what happened and what to do next, in the user's language, without blame.

## 3. Colour

Roles, not colours, are what a screen uses.

| Role | Token | Rules |
| --- | --- | --- |
| Page and cards | `surface`, `surface-2`, `surface-3` | Cards on `surface-2` sit on `surface` with a `border` hairline; `surface-3` is pressed/hover and the number pad. |
| Text | `ink`, `ink-muted`, `ink-subtle`, `ink-inverse` | `ink` for content, `ink-muted` for labels and table headers, `ink-subtle` only for placeholders and helper text at 13px or larger. |
| Brand and primary | `brand-600` with `brand-700` pressed; `brand-50`, `brand-100` tints; `brand-800` text on tints | One primary action per region. Selected rows take `brand-50` with `brand-800` text, not a filled bar. |
| Dark panels | `surface-dark`, `surface-dark-2` with `ink-inverse` text and `brand-500` for links | The POS total panel, customer display and website hero bands. Never more than one dark panel in view on the POS. |
| Destructive | `red-600` on `surface`; `red-50` background with `red-600` text | Void, refund, delete, overdue kadan. Always paired with a confirmation and a reason field. |
| Marketing accent | `brand-red` | Badges and marks over 24px only. Never for text, borders of inputs or status. |
| Offline, pending, warning | `amber-600` on `surface`; `amber-50` background | Offline chip, pending sync count, unverified UPI payment, scale verification due. |
| Online, verified, success | `green-600` on `surface`; `green-50` background | Synced, payment verified, saved. |
| Focus | `focus` (alias of `brand-600`) | 2px ring, 2px offset, on every interactive element, both themes. |

Rules:

- Every text and background pairing above meets 4.5:1 in both themes; `brand-red` is the one brand colour that does not, which is why it is decorative only.
- States that must be told apart (online, offline, verified) differ in lightness and are always paired with a word or icon; colour alone never carries meaning.
- Dark theme is a first-class theme for the POS at night and for the customer display. Tokens carry both values; components never hard-code a hex.

## 4. Typography

Families: `sans` (Inter with Noto Sans Tamil fallback) for the interface, `tamil` (Noto Sans Tamil first) for Tamil-led text, `mono` (JetBrains Mono) for receipts and codes. All three are Google-hosted faces; load `Inter:wght@400;500;600;700`, `Noto+Sans+Tamil:wght@400;500;600;700` and `JetBrains+Mono:wght@400;600` with `display=swap`.

- Numerals in the interface use tabular figures: `font-feature-settings: "tnum" 1` on every amount, quantity and code, so columns of money align.
- Scale: `display-total` 48 for the grand total; `display-amount` 32 for dashboard figures; `h1` 28, `h2` 22, `h3` 18; `body` 16; `small` 14; `caption` 13 is the floor. `pos-line` 18 and `pos-key` 15 serve the counter; `kbd` 12 in mono is the only exception to the 13px floor and appears only inside keyboard-hint chips next to larger text.
- Headings are weight 600, never 700 except `display-total`. Letter spacing is default; tracking is not applied to Tamil.
- Paragraph measure: 60 to 75 characters in admin and website body text.

## 5. Spacing, radius, elevation and density

- The grid is 4px (`space-1`). Component padding is `space-3`; card padding `space-4`; section gaps `space-6`; page margins `space-12` on desktop and `space-4` on phones.
- Radii: `radius-sm` for inputs and chips, `radius-md` for buttons, cards and quick keys, `radius-lg` for panels and dialogs, `radius-pill` for status pills.
- Elevation: `shadow-1` for raised cards on `surface-2`, `shadow-2` for dialogs, menus and toasts. Nothing else casts a shadow.
- Density presets: **Counter** (POS: rows `pos-row` 48px, controls `control-lg` 56px, type `pos-line`) and **Office** (admin: rows `control` 44px, type `small` in tables, `body` elsewhere). The website uses Office spacing with `body` text and `space-12` sections.

## 6. Iconography

Stroke icons on a 24px grid with a 1.5px stroke (the Lucide style), `icon` 24px by default and 20px inside dense rows; icons take `currentColor`. Decorative icons are `aria-hidden="true"`; an icon-only button always has an `aria-label` in the user's language. No emoji anywhere in the product. Payment-mode icons (cash, UPI, card, kadan) are the one custom set, drawn to the same grid.

## 7. Logo and share images

The Webshopify marks live in this system's asset store (card: `api/assets/Other.md`):

- **Logo for light backgrounds** — asset `6280394bd96d1d5f993d8b2be41ce467` (PNG). Use on `surface`, `surface-2` and `brand-50`.
- **Logo for dark backgrounds** — asset `f32116eb098682d00fc8785f8b323d4a` (PNG). Use on `surface-dark`, `brand-700` and website hero bands.
- **Share image** — asset `851c3df3bbc67795c1a6a33178b8dd2e` (PNG, 1200×630 class). Default Open Graph image for product pages until a Webshopify One-specific one exists.

Rules: clear space around the mark equals the height of its letterforms; minimum width 120px on screen, 24mm in print; never recolour, outline, rotate or place over photographs; where only text can be shown (receipts, SMS), the name is written "Webshopify One" with the parent "by Webshopify India" in `small`. Request SVG masters from the owner for crisp rendering at every size (OD-015 covers the legal names that accompany the mark).

## 8. Components

The catalogue below is the design contract; live previews with the component bundle arrive in the Design Freeze release. Each component is designed first for the keyboard and for a 1366×768 non-touch screen, then for touch.

| Component | Purpose and rules |
| --- | --- |
| Button | Primary (`brand-600`), secondary (`surface` with `border-strong`), ghost, destructive (`red-600`). Height `control`, `control-lg` on the POS. Shows a `kbd` hint when a shortcut exists. Loading state replaces the label, never shrinks the button. |
| Input and Field | Height `control`; label above in `ink-muted`; helper or error text below at `caption`; error border `red-600` plus message, never colour alone. Numeric fields right-align and use tabular numerals. |
| Number pad | 3×4 keys at `control-lg` on `surface-3`, `radius-md`; used for quantity, weight, cash tendered. |
| Quick key | Tile `quick-key` high, `radius-md`, `brand-50` at rest, `brand-100` hover, `brand-800` label in `pos-key`; two lines maximum; optional price in `small`. |
| Item row | `pos-row` height, `pos-line` name, quantity × rate, line total right-aligned; selected row `brand-50`; discount shown as a second line in `small`. |
| Amount | `display-total` or `display-amount` with the currency symbol in `ink-muted` at 60% size; tabular numerals; Indian grouping. |
| Status pill | `radius-pill`, `caption` weight 600, icon plus word: Online (`green-600`), Offline (`amber-600`), Syncing (`brand-600`), Pending 12 (`amber-600`). Never red. |
| Payment mode | `control-lg` segmented buttons: Cash, UPI, Card, Kadan; shortcuts F6–F9; selected state `brand-600` filled. |
| Table | `small` cells in admin, header on `surface-2` in `ink-muted`; hairline rows; numeric columns right-aligned; row height `control`; horizontal scroll inside a box on narrow screens. |
| Dialog | `radius-lg`, `shadow-2`, title `h3`, one primary action, Esc closes; destructive dialogs require a reason. |
| Toast | Bottom-left on desktop, top on phone; `shadow-2`; auto-dismiss except errors. |
| Tabs | Underline style, `brand-600` indicator; never more than six. |
| Customer card | Name, phone, kadan balance (amber when outstanding, red when overdue), limit bar. |
| Receipt preview | `receipt` mono at 48 or 32 columns on `surface`, framed by a `border` hairline; mirrors the printed layout including Tamil raster blocks. |
| Keyboard hint | `kbd` on `surface-3`, `radius-sm`, 20px high, placed after the label. |
| Empty state | One sentence and one action; no illustration. |

## 9. Patterns

- **Offline state.** A single `amber-600` pill in the POS header reads "Offline · 12 pending" and tooltips the last successful sync. Billing controls do not change. When back online the pill turns `green-600` "Online" for a few seconds, then recedes to a dot.
- **Keyboard map (POS).** F1 search, F2 quantity, F3 discount, F4 hold, F5 customer, F6 cash, F7 UPI, F8 card, F9 kadan, F10 print, Esc cancel, Enter confirm. Hints appear on the buttons; the map is printable.
- **Money.** Amounts align right; totals use `display-total` on `surface-dark`; GST breakup sits under the total in `caption` `ink-inverse` at 80% opacity.
- **Errors.** Inline where the user acts; a banner only when the whole screen is affected; never a blocking modal for a network problem.
- **Confirmation of risky actions.** Void, refund, discount above limit and kadan-limit override ask for a manager PIN inside the same dialog and record a reason.
- **Approvals and audit.** Every override shows the approving manager's name on the receipt line in `caption`.

## 10. Accessibility

- Contrast 4.5:1 for text and 3:1 for icons, borders and focus rings in both themes.
- Focus visible on everything; tab order follows the visual order; the POS is fully operable without a mouse.
- Touch targets 44px minimum; 56px for primary POS actions.
- Reduced motion respected: no decorative animation; progress indicators remain.
- Screen readers: real buttons, inputs and tables; status changes announced politely.
- Language attributes set per string (`lang="ta"` / `lang="en"`) so screen readers pronounce Tamil correctly.

## 11. Consuming this system

- Design: colours and text styles appear in the Design canvas pickers once this system is installed on a canvas; the logos are read by asset id from `api/assets/Other.md`.
- Engineering: `tokens.json` is the source; the compiled `tokens.css` exposes every token as a CSS custom property (`--brand-600`, `--space-4`, `--radius-md`) and every type style as a class (`.pos-line`). The Angular design-system library in the product monorepo reads the same file; the repository copy lives at `Docs/Design/design-system/project/` in `webshopify-india/Webshopify-ONE`.
- Fonts are Google-hosted; the POS bundles them locally for offline use, with the Tamil raster pipeline using the same Noto Sans Tamil face for receipts.


---

## Consuming this system (generated — do not edit)

Every path named below is under `project/` in this design system: read `project/api/tokens.md`, not `api/tokens.md`.

This system has no readable tokens and no components yet: the text above and the asset cards below are the whole guide.

**Read, per thing:** stored assets and their paths: `api/assets/<Group>.md`. After this README, fetch the cards and fonts you need in ONE message as parallel calls — none depends on another.

**Two rules.** Before you use a thing — a component, a token group, an icon, an asset — read its card from the index below; a value you did not read from a card is a guess. `manifest.json` and `design-system.json` are sources for tools: hand them over. `SKILL.md` and `artifact-type/` beside them are authoring guidance, not needed to consume the system.

## Index (generated — do not edit)

**Icons and assets**

- `api/assets/Other.md` — 4 files, by asset id. (1.0k)
