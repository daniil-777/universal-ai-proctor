# docsight Studio: design system

Material Design 3 in the Google Workspace flavour (decision `docs/decisions/0003-studio-material-design.md`):
tonal surfaces, a navigation rail, rounded shapes, state layers, the Material type scale and a blue primary.
Calm, precise, dense where people work. No UI kit: a small set of own components on Tailwind CSS 4.

See every token and every component live at **`/design`** (current theme, or light and dark side by side).

## Rules

1. **Tokens only.** A component names a role (`primary`, `on-surface-variant`), never a colour, radius,
   shadow or duration. Tailwind's own palette, radii, shadows and type sizes are removed from the theme, so a
   utility can only name a token of this system.
2. **Status is never colour alone.** Every status has a tone, an icon of its own shape and a word.
3. **One focus ring.** Everything that takes focus shows a 2 px `primary` ring with a 2 px offset.
4. **Every interactive element has an accessible name**; an icon has a label or is hidden from assistive
   technology. An icon-only button shows its name as a tooltip.
5. **Offline.** No request leaves the Studio's origin: fonts and icons are in the build. `e2e/offline.spec.ts`
   fails when a built file contains a URL to another host.
6. **All user-visible text comes from the catalogue** (`src/i18n`). Stage ids, engine ids, field names and file
   formats are data and stay as they are.
7. **The Studio decides nothing.** A confidence bar takes its colour from the status the service set; there
   are no thresholds in the UI.

## Where things live

| Path | Contains |
| --- | --- |
| `src/styles/tokens.css` | Every token, once. Colours as `light-dark(<light>, <dark>)` |
| `src/styles/theme.css` | The mapping of the tokens into Tailwind's theme |
| `src/styles/base.css` | Scheme switching, body type, the focus ring, reduced motion |
| `src/styles/ui/*.css` | The skins of the components (`.ds-*` classes), one file per family |
| `src/components/` | The base components; each has a behaviour test beside it |
| `src/product/` | AppShell, PromptField, PageViewer |
| `src/lib/geometry.ts` | All box maths of the page viewer, pure and tested |
| `src/icons/symbols.ts` | Generated icon paths (`npm run icons`) |
| `src/i18n/en.ts`, `de.ts` | The string catalogues |
| `src/design/` | The gallery behind `/design` |

## Colour

Seed: Google blue. The page is tinted (`background`); content sits on `surface` as a rounded sheet. In the dark
scheme the sheet is the darker of the two, as in Google Workspace.

<!-- roles:start -->
| Role | Light | Dark |
| --- | --- | --- |
| primary | `#0b57d0` | `#a8c7fa` |
| on-primary | `#ffffff` | `#062e6f` |
| primary-container | `#d3e3fd` | `#0842a0` |
| on-primary-container | `#041e49` | `#d3e3fd` |
| secondary | `#00639b` | `#7fcfff` |
| on-secondary | `#ffffff` | `#003355` |
| secondary-container | `#c2e7ff` | `#004a77` |
| on-secondary-container | `#001d35` | `#c2e7ff` |
| tertiary | `#146c2e` | `#6dd58c` |
| on-tertiary | `#ffffff` | `#0a3818` |
| tertiary-container | `#c4eed0` | `#0f5223` |
| on-tertiary-container | `#072711` | `#c4eed0` |
| error | `#b3261e` | `#f2b8b5` |
| on-error | `#ffffff` | `#601410` |
| error-container | `#f9dedc` | `#8c1d18` |
| on-error-container | `#410e0b` | `#f9dedc` |
| background | `#f0f4f9` | `#1e1f20` |
| surface | `#ffffff` | `#131314` |
| surface-container-lowest | `#ffffff` | `#0e0e0e` |
| surface-container-low | `#f8fafd` | `#1b1b1b` |
| surface-container | `#f0f4f9` | `#1e1f20` |
| surface-container-high | `#e9eef6` | `#282a2c` |
| surface-container-highest | `#dde3ea` | `#333537` |
| on-surface | `#1f1f1f` | `#e3e3e3` |
| on-surface-variant | `#444746` | `#c4c7c5` |
| outline | `#747775` | `#8e918f` |
| outline-variant | `#c4c7c5` | `#444746` |
| inverse-surface | `#303030` | `#e3e3e3` |
| inverse-on-surface | `#f2f2f2` | `#303030` |
| inverse-primary | `#a8c7fa` | `#0b57d0` |
| success | `#146c2e` | `#6dd58c` |
| on-success | `#ffffff` | `#0a3818` |
| success-container | `#c4eed0` | `#0f5223` |
| on-success-container | `#072711` | `#c4eed0` |
| warning | `#8f4f00` | `#ffbb29` |
| on-warning | `#ffffff` | `#422c00` |
| warning-container | `#ffdf99` | `#5c3d00` |
| on-warning-container | `#3b2600` | `#ffdf99` |
| info | `#00639b` | `#7fcfff` |
| on-info | `#ffffff` | `#003355` |
| info-container | `#c2e7ff` | `#004a77` |
| on-info-container | `#001d35` | `#c2e7ff` |
<!-- roles:end -->

`scrim` is black at 32% (light) and 60% (dark). `success`, `warning` and `info` are additions to the M3
baseline; each has the same four roles as `error`.

### Theme

The scheme comes from `color-scheme`. Without an attribute the page follows the system; `data-theme="light"` or
`data-theme="dark"` on `<html>` forces one. The switch in the app bar offers Light, Dark and System and stores
the choice in `localStorage` (`docsight.studio.theme`). `public/theme-init.js` applies it before the first
paint; it is a same-origin file, not an inline script, so a strict Content-Security-Policy can stay in place.
Because the tokens are plain custom properties, `data-theme` on any subtree re-themes just that subtree: the
gallery uses this to show both schemes side by side.

### Contrast (WCAG 2.2 AA)

Every text/background pair the Studio uses, with its ratio in both schemes. Text needs 4.5:1; outlines, focus
rings and icons that are not the only carrier of meaning need 3:1. A background written as `a + b 10%` is `b`
at that opacity over `a`: a state layer or a status tint. Disabled content (38% opacity) is exempt by the
standard and is never the only way to learn something.

The table is generated: `npm run contrast -- write`. `src/styles/tokens.test.ts` asserts every pair and fails
when this table no longer matches the tokens.

<!-- contrast:start -->
| Text | Background | Min | Light | Dark | Used for |
| --- | --- | --- | --- | --- | --- |
| on-surface | surface | 4.5 | 16.48 | 14.47 | Body text, titles, table cells |
| on-surface | background | 4.5 | 14.92 | 12.86 | Body text, titles, table cells |
| on-surface | surface-container-low | 4.5 | 15.76 | 13.42 | Body text, titles, table cells |
| on-surface | surface-container | 4.5 | 14.92 | 12.86 | Body text, titles, table cells |
| on-surface | surface-container-high | 4.5 | 14.15 | 11.22 | Body text, titles, table cells |
| on-surface | surface-container-highest | 4.5 | 12.75 | 9.60 | Body text, titles, table cells |
| on-surface-variant | surface | 4.5 | 9.39 | 10.90 | Secondary text, icons, placeholders, column headers |
| on-surface-variant | background | 4.5 | 8.51 | 9.69 | Secondary text, icons, placeholders, column headers |
| on-surface-variant | surface-container-low | 4.5 | 8.98 | 10.11 | Secondary text, icons, placeholders, column headers |
| on-surface-variant | surface-container | 4.5 | 8.51 | 9.69 | Secondary text, icons, placeholders, column headers |
| on-surface-variant | surface-container-high | 4.5 | 8.06 | 8.45 | Secondary text, icons, placeholders, column headers |
| on-surface-variant | surface-container-highest | 4.5 | 7.27 | 7.23 | Secondary text, icons, placeholders, column headers |
| primary | surface | 4.5 | 6.39 | 10.80 | Text buttons, links, selected tab, focused field label |
| primary | background | 4.5 | 5.78 | 9.60 | Text buttons, links, selected tab, focused field label |
| primary | surface-container-low | 4.5 | 6.11 | 10.02 | Text buttons, links, selected tab, focused field label |
| primary | surface-container | 4.5 | 5.78 | 9.60 | Text buttons, links, selected tab, focused field label |
| on-primary | primary | 4.5 | 6.39 | 7.50 | Filled button, skip link |
| on-primary-container | primary-container | 4.5 | 12.57 | 7.04 | FAB, drop overlay, selection |
| on-secondary-container | secondary-container | 4.5 | 13.18 | 7.20 | Tonal button, active navigation pill, selected rows and chips |
| on-tertiary-container | tertiary-container | 4.5 | 12.61 | 7.32 | Tertiary accents |
| error | surface | 4.5 | 6.54 | 10.87 | Error text, destructive text button |
| error | surface-container-low | 4.5 | 6.25 | 10.09 | Error text inside the request field |
| on-error | error | 4.5 | 6.54 | 7.66 | Badge, destructive filled button |
| on-error-container | error-container | 4.5 | 12.77 | 7.17 | Error banner, rejected chip |
| success | surface | 4.5 | 6.53 | 10.21 | Status word and icon: ok |
| on-success | success | 4.5 | 6.53 | 7.25 | On success fills |
| on-success-container | success-container | 4.5 | 12.61 | 7.32 | Success banner, ok chip |
| warning | surface | 4.5 | 6.39 | 10.96 | Status word and icon: flagged |
| warning | surface-container-low | 4.5 | 6.11 | 10.16 | Flagged status on tinted panels |
| on-warning | warning | 4.5 | 6.39 | 7.78 | On warning fills |
| on-warning-container | warning-container | 4.5 | 11.12 | 7.66 | Warning banner, flagged chip |
| info | surface | 4.5 | 6.45 | 10.85 | Status word and icon: corrected, cached |
| on-info | info | 4.5 | 6.45 | 7.65 | On info fills |
| on-info-container | info-container | 4.5 | 13.18 | 7.20 | Info banner, corrected chip |
| tertiary | surface | 4.5 | 6.53 | 10.21 | JSON strings |
| secondary | surface | 4.5 | 6.45 | 10.85 | JSON numbers, dialog icon |
| inverse-on-surface | inverse-surface | 4.5 | 11.79 | 10.28 | Snackbar and tooltip text |
| inverse-primary | inverse-surface | 4.5 | 7.68 | 4.98 | Snackbar action |
| outline | surface | 3 | 4.53 | 5.83 | Field and button outlines (non-text, 3:1) |
| outline | background | 3 | 4.10 | 5.19 | Outlines on the page background (non-text, 3:1) |
| outline | surface-container-low | 3 | 4.33 | 5.41 | Drop-zone outline in the request field (non-text, 3:1) |
| primary | surface | 3 | 6.39 | 10.80 | Focus ring (non-text, 3:1) |
| primary | background | 3 | 5.78 | 9.60 | Focus ring on the page background (non-text, 3:1) |
| on-surface | surface + on-surface 10% | 4.5 | 13.53 | 11.51 | Text on a hovered or pressed row (10% state layer) |
| on-surface-variant | surface + on-surface-variant 10% | 4.5 | 7.99 | 9.00 | Icon button, hovered or pressed (10% state layer) |
| on-surface-variant | background + on-surface-variant 10% | 4.5 | 7.27 | 7.79 | Navigation item on the page background, hovered |
| primary | surface + primary 10% | 4.5 | 5.48 | 8.93 | Text button, hovered or pressed (10% state layer) |
| on-primary | primary + on-primary 10% | 4.5 | 5.25 | 6.37 | Filled button, hovered or pressed (10% state layer) |
| on-secondary-container | secondary-container + on-secondary-container 10% | 4.5 | 10.85 | 5.74 | Tonal surfaces, hovered or pressed (10% state layer) |
| on-surface | surface + warning-container 38% | 4.5 | 14.95 | 11.99 | Result cell tinted for status (warning-container at 38%) |
| warning | surface + warning-container 38% | 3 | 5.80 | 9.08 | Status icon in a tinted result cell (warning, non-text, 3:1) |
| on-surface | surface + error-container 38% | 4.5 | 15.07 | 12.06 | Result cell tinted for status (error-container at 38%) |
| error | surface + error-container 38% | 3 | 5.98 | 9.06 | Status icon in a tinted result cell (error, non-text, 3:1) |
| on-surface | surface + info-container 38% | 4.5 | 14.94 | 11.88 | Result cell tinted for status (info-container at 38%) |
| info | surface + info-container 38% | 3 | 5.84 | 8.91 | Status icon in a tinted result cell (info, non-text, 3:1) |
| on-surface | surface + surface-container-highest 38% | 4.5 | 15.00 | 12.72 | Result cell tinted for status: missing |
| on-surface | surface + primary 8% | 4.5 | 14.59 | 12.50 | Selected grid row (primary at 8%) |
| primary | surface-container-high | 4.5 | 5.48 | 8.38 | Text buttons in a dialog |
| primary | secondary-container | 3 | 4.92 | 5.44 | Checked radio mark on a selected row (non-text, 3:1) |
| on-surface-variant | secondary-container | 4.5 | 7.23 | 5.49 | Secondary text that stays on a selected row |
| overlay-contrast | overlay-evidence-outline | 4.5 | 4.65 | same | Evidence label on a page |
| overlay-contrast | overlay-selected | 4.5 | 6.39 | same | Selected element label on a page |
| overlay-contrast | overlay-order | 4.5 | 10.47 | same | Reading-order number on a page |
<!-- contrast:end -->

### Page overlays

Overlay colours are drawn on page images, which are paper-white in both schemes, so they do not change with
the theme. Each has an entry in the layer panel of the viewer.

| Layer or role | Token | Colour |
| --- | --- | --- |
| Title or heading | `--ds-overlay-title` | `#0b57d0` |
| Paragraph | `--ds-overlay-paragraph` | `#5f6368` |
| List item | `--ds-overlay-list` | `#00838f` |
| Table, table grid | `--ds-overlay-table` | `#188038` |
| Figure | `--ds-overlay-figure` | `#8430ce` |
| Caption | `--ds-overlay-caption` | `#795548` |
| Header, footer, page number | `--ds-overlay-furniture` | `#9aa0a6` |
| Key and value | `--ds-overlay-key-value` | `#c2185b` |
| Formula | `--ds-overlay-formula` | `#3949ab` |
| Checkbox | `--ds-overlay-checkbox` | `#827717` |
| Word box | `--ds-overlay-word` | `#1a73e8` |
| Reading order | `--ds-overlay-order` | `#3c4043` |
| Evidence (fill, outline) | `--ds-overlay-evidence`, `-outline` | `#f9ab00`, `#b06000` |
| Selection | `--ds-overlay-selected` | `#0b57d0` |
| Confidence: unsure, middle, sure | `--ds-overlay-heat-low`, `-mid`, `-high` | `#d93025`, `#f9ab00`, `#188038` |

The confidence ramp is a picture of the reader's scores (red below 0.5, amber at 0.75, green from 0.95). It
decides nothing.

## Type

Roboto Flex (variable, weight axis) for the interface; Roboto Mono for ids, hashes, engine names and JSON.
Both are bundled from `@fontsource-variable/*` (SIL OFL 1.1), Latin and Latin Extended only: four files,
114 KB. Weights are 400 and 500.

| Utility | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `text-display-lg`, `-md`, `-sm` | 57/64, 45/52, 36/44 | 400 | Not used by the product yet |
| `text-headline-lg`, `-md`, `-sm` | 32/40, 28/36, 24/32 | 400 | The question on Ask, dialog titles |
| `text-title-lg` | 22/28 | 400 | Workspace titles (`h1`), empty states |
| `text-title-md`, `-sm` | 16/24, 14/20 | 500 | Section and panel titles, tabs |
| `text-body-lg` | 16/24 | 400 | The request field, 56 px form fields |
| `text-body-md` | 14/20 | 400 | Body text: the default |
| `text-body-sm` | 12/16 | 400 | Supporting text, tooltips |
| `text-label-lg` | 14/20 | 500 | Buttons, chips |
| `text-label-md`, `-sm` | 12/16, 11/16 | 500 | Labels, column headers, badges |
| `text-dense` | 13/20 | 400 | Grids, trees, queues, timelines |
| `text-code` + `font-mono` | 12/18 | 400 | Ids, hashes, JSON |

Tracking follows Material but is a little tighter, as in Workspace. Numbers that line up use `.tabular`.

## Shape, elevation, state, motion, density

| Scale | Values |
| --- | --- |
| Shape | `rounded-xs` 4, `-sm` 8, `-md` 12, `-lg` 16, `-xl` 28, `-full`. Fields 4, chips 8, cards 12, the content sheet 16, dialogs and the request field 28, buttons full |
| Elevation | `shadow-0` to `shadow-3`. 1: the page in the viewer, a hovered filled button. 2: menus, the layer panel. 3: dialogs, the snackbar, FABs |
| State layers | A wash of the content colour: hover 8%, focus 10%, pressed 10% (`.ds-state`) |
| Disabled | Content at 38%, container at 12% of `on-surface` |
| Motion | Durations `short2` 100 ms, `short4` 200 ms, `medium2` 300 ms, `long2` 500 ms; the M3 standard and emphasized easing curves |
| Density | Rows 36 px (`--ds-density-row`) or 40 px; form fields 56 px; controls 40 px, compact 32 px |

**Reduced motion.** With `prefers-reduced-motion: reduce` every transition and animation stops. Motion that
says "working" (spinners, indeterminate progress) is marked `data-essential-motion` and becomes a slow fade
instead of freezing.

## Status

| Field status | Tone | Icon | Word |
| --- | --- | --- | --- |
| `ok` | success | `check_circle` | OK |
| `flagged` | warning | `flag` | Flagged |
| `rejected` | error | `cancel` | Rejected |
| `missing` | neutral | `do_not_disturb_on` | Missing |
| `corrected` | info | `person_edit` | Corrected |

| Stage run | Tone | Icon | Word |
| --- | --- | --- | --- |
| `ok` | success | `check_circle` | OK |
| `cached` | info | `bolt` | Cached |
| `failed` | error | `error` | Failed |
| `skipped` | neutral | `skip_next` | Skipped |
| running | primary | `progress_activity`, turning | Running |

`StatusChip` shows them as a chip, as icon and word, or as an icon whose word is its accessible name and
tooltip. In the results grid a passed value carries no mark and no tint, so that only cells that need
attention draw the eye; its status is still there as hidden text.

## Icons

Material Symbols, outlined, compiled to inline SVG path data by `scripts/build-icons.mjs` from
`@material-symbols/svg-600` (Apache-2.0). No icon font is shipped. The package draws for the 48 px optical
size, where weight 400 gives a 1.5 px stroke at 24 px; weight 600 gives the 2 px stroke of Google's 24 px
icons, which is the size this UI uses (20 px in dense places). A test fails when an icon is compiled that
nothing uses.

## Keyboard

| Where | Keys |
| --- | --- |
| Everywhere | `/` search · `Tab` reaches everything, the skip link first · `Esc` closes, cancels, clears |
| Request field | `Ctrl`+`Enter` plans · `Enter` is a new line · `Esc` cancels a recording |
| Page viewer | `←` `→` pages · `L` layers · `E` next evidence · `[` `]` elements · `+` `−` zoom · `0` fit page |
| Review | `A` accept · `C` correct · `N` not in document · `D` draw a box · `J` `K` next, previous |
| Data grid | Arrows · `Home` `End` · `Ctrl`+`Home`/`End` · `PageUp` `PageDown` · `Enter` sorts or opens |
| Split panes | Arrows 16 px, with `Shift` 64 px · `Home` `End` · double click resets |
| Menus, selects, tabs, segmented buttons | The ARIA patterns: arrows, `Home`, `End`, type-ahead, `Esc` |

## Components

Base (`src/components`): Button, IconButton, Fab, AssistChip, FilterChip, InputChip, StatusChip, TextField,
TextArea, Select, Switch, Checkbox, SegmentedButton, Tabs, Dialog, Menu, Snackbar, Tooltip, Card, CardButton,
List, ListItem, Banner, EmptyState, Skeleton, LinearProgress, CircularProgress, Badge, SplitPane, DataGrid,
FieldCell, JsonView, ConfidenceBar, KeyboardHint.

Product (`src/product`): AppShell, PromptField (with `useVoiceInput`), PageViewer.

Conventions: a component is a `.ds-*` skin plus a React part that owns behaviour, semantics and names. Floating
surfaces (menu, list box, tooltip, dialog) render at the end of `<body>` and take the theme of the page.
Text fields are the outlined M3 field with a floating label; the compact 40 px size keeps the label as the
accessible name.

## Languages

English is the source catalogue (`en.ts`); `de.ts` is typed against it, so a missing key does not compile.
To add a language: add `fr.ts`, one line to `loaders` and one to `locales` in `src/i18n/index.ts`. Every
catalogue except English is its own chunk and is fetched when chosen. Tests check that the catalogues have
the same keys and placeholders, that plural pairs stay pairs, and that no key is unused.

## Tooling notes

- **TypeScript.** `tsc --noEmit` runs TypeScript 7 (`typescript7`, the native compiler). ESLint's parser
  needs the JavaScript compiler API, which TypeScript 7 does not ship and `typescript-eslint` 8 does not
  accept (`<6.1`), so the package named `typescript` is 6.0.x and is used by ESLint only.
- **Screenshots.** `node scripts/screenshots.mjs <url> <dir> [filter] [tiles]` captures every workspace and
  the gallery at 1440x900 and 1024x768, light and dark.
- **Sample data.** Until the service exists the Studio runs on `src/api/mock.ts`. Add `?state=loading`,
  `?state=error` or `?state=empty` to any address to see those states. Build with `VITE_DOCSIGHT_API=live` to
  talk to the service; the sample data is then not in the bundle.
