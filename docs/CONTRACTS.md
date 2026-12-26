# Contracts

Shared rules for all work on the repo. Changes to `packages/shared` or this file are made when integrating into `main`.

## Stack
- npm workspaces monorepo, TypeScript strict, Node ≥ 22.
- `apps/server`: Fastify 5 + SQLite (better-sqlite3). `apps/web`: React 18 + Vite 6 + React Router 6.
- `packages/shared`: zod schemas and types used by both sides. Tests: Vitest (`*.test.ts` next to the code).
- `npm run dev` starts both; `npm run check` = typecheck + tests (must pass before any delivery).

## Data contracts (`packages/shared`)
| File | Contract |
| --- | --- |
| `sync.ts` | `SyncFields` on every synced record: client UUID, `createdAt`, `updatedAt`, `version`, soft `deletedAt`. Change log with monotonically increasing `seq`. |
| `entities.ts` | `Campaign`, `Entity` (discriminated by `type`: location, shop, npc, faction, item, monster, threat, pc, document) with type-specific `data`; `parentId` builds the place hierarchy. `EntityIndexEntry` is the light row of `GET entities?view=index` (pages up to 1000; `types=a,b`), used by lists and pickers. `NameCulture` with used names. NPCs (`statsRef`, `spells`) and monsters (`spells`) link book spells as an ordered list of BookRefs. |
| `mentions.ts` | Mentions in Markdown bodies: `@[Label](entity:<uuid>)` and `@[Label](5e:<bookRef>)`. Roll-table embeds `@[Label](table:<uuid>)` (custom table from `features/tables`, rendered as a roll button; not a mention, no backlinks): `extractTableEmbeds` / `formatTableEmbed`. Prepared-combat links `@[Label](combat:<uuid>)` (a `combats` record, rendered as a link that opens the combat tracker with that encounter; not a mention, no backlinks): `extractCombatLinks` / `formatCombatLink`. `5e:` mentions render as links that open the book entry in a side sheet (`features/reference/BookSheet`, lazy) without leaving the page. |
| `calendar.ts` | `DatedEvent` (birth, death, founding, deadline, custom on a `{ year, month, day }` calendar date) stored in `data.dates` of NPCs, factions, locations and threats; `dayOrdinal`, `crossedDates` (dates in `(before, after]` are announced once per advance), `ageOn`. |
| `zones.ts` | `ZoneProfile` (biome, danger, wealth, civilization, dominant faction, name culture, tone, tables) and `resolveZoneProfile` inheritance. Every generator reads its parameters from here. |
| `data5e.ts` | `BookRecord` (normalized 5e.tools record, original kept in `raw`), `BookRef` = `<kind>/<slug>\|<source>`, edition rule `isAllowedSource` (published before 2024-09-01). |
| `api.ts` | Base `/api/v1`, error shape, cursor pages, optimistic concurrency (409 `version_conflict`), route prefix per feature (`ROUTES`). |

## Sessions (`apps/server/src/features/sessions`)
Session state lives in the JSON `data` column (no migration for new optional fields). Besides `prep`, `log`, `loot`,
`revealed` and `improvised`, a session keeps `cast` (ordered campaign entity ids likely to appear) and `combats`
(ordered ids of linked prepared combats); both optional, unique, and kept through close/reopen. Table opens a linked
combat at `/table/combat?campaign=…&encounter=…&start=1`, which rolls monster initiative and starts it once (or waits for
the party's initiative) through `startPrepared` in `features/combat/model.ts`.

## Database
- Migrations in `apps/server/src/db/migrations.ts`, tracked with `PRAGMA user_version`. Append, never edit a merged one.
- Every synced table has the sync columns; every write calls `recordChange` in the same transaction.
- Entity type-specific fields live in the JSON `data` column.

## Folder map
| Area | Folders |
| --- | --- |
| Shared contracts, core, database, docs | repo root, `packages/shared`, `apps/*/src/core`, `apps/server/src/db`, `docs/` |
| Book data import | `packages/data-5e` |
| Statblock and rules renderer | `packages/render-5e` |
| Rules reference | `apps/*/src/features/reference` |
| World (entities, shops, PCs) | `apps/*/src/features/world` |
| Campaign tree (drag to re-parent) | `apps/web/src/features/world/tree` |
| Map | `apps/*/src/features/map` |
| Generators and custom tables | `packages/generators`, `apps/*/src/features/{tables,encounters,generate}` |
| Combat tracker | `apps/*/src/features/combat` |
| Sessions, journal and loot ledger | `apps/*/src/features/sessions` |
| Party panel | `apps/web/src/features/party` |
| Living world (calendar, clocks, travel, rests, dates) | `apps/*/src/features/world-clock` |
| AI prompts | `apps/web/src/features/ai` |
| Sync and Table mode (offline) | `apps/web/src/sync`, `apps/web/src/table-mode` |
| Notion import | `tools/import-notion` |
| Demo campaign seed | `tools/seed-demo` |
| End-to-end tests | `e2e/` |

A feature registers server routes as a Fastify plugin under its `ROUTES` prefix, and web routes in
`apps/web/src/main.tsx` (the only shared file features may touch, one line each).
Server features read book data from `deps.book`; they never open `book.sqlite` themselves. A web POST whose body is
not JSON must send the `x-dmsp-client` header, as `api()` does, or the cross-site check rejects it over plain HTTP.
New migrations are appended in `apps/server/src/db/migrations.ts`.

## Privacy (public repo)
- Never commit book data, campaign data, Notion exports or keys. Paths come from `.env` (`FIVETOOLS_DATA_DIR`, `APP_DATA_DIR`), see `.env.example`.
- Tests and fixtures use **SRD 5.1 content only** (CC-BY-4.0), never non-SRD book text or the user's campaign.

## UI
- UI in English and Castellano; every string goes through `t()` with keys in `apps/web/src/core/i18n.ts` and `i18n.es.ts`.
- Colours and sizes only from the tokens in `apps/web/src/core/theme.css` (see “UI system v3” below).
- Two modes: `/manage/*` (PC, sidebar) and `/table/*` (tablet, bottom tab bar, `--touch` targets).

## UI system v3
Live reference: `/manage/style` (lazy, not in the nav). Source: `apps/web/src/core/theme.css` and `apps/web/src/core/ui/`.

**Themes.** `<html data-theme>` is `oled` (default, blue-black and amber), `leather` (saddle brown, vellum text, brass) or
`parchment` (light). The header toggle stores it in `localStorage["dmsp.theme"]`; `index.html` applies it before first paint.
Write CSS once with tokens and it works in all three. All text/background token pairs are WCAG AA.

**Tokens:**
- Surfaces carry the depth, from back to front: `--rail` (header and navigation), `--bg` (page), `--surface` (a panel),
  `--surface-2` (a control or a hovered row), `--surface-3` (a button, or what floats). `--field` is the inside of inputs.
- Borders: `--border-control` outlines fields; `--border` is the hairline between table rows. Panels, cards and buttons have none.
- Text: `--text`, `--text-muted`, `--text-faint`; accent `--accent`, `--accent-hover`, `--accent-soft`, `--on-accent`, `--focus`.
- States: `--danger`/`--danger-text`, `--danger-bg`, `--danger-solid` + `--on-danger`; `--ok`, `--warning`, `--info` with `-bg` tints.
- Entity types: `--entity-{location,npc,faction,shop,item,monster,threat,pc,document}` (+ `--entity-tint` behind their icons).
- Shape/space: `--radius-sm|--radius|--radius-lg|--radius-pill`, `--gap`, `--gap-xs`, `--gap-sm`, `--space`, `--page-inset`, `--page-max`.
- Depth: `--shadow` and `--shadow-lg`, only for what floats over the page (menus, dialogs, dragged items); `--scrim`.
- Type: `--font`, `--font-display` (page, section and dialog titles only), `--font-hero|--font-title|--font-heading|--font-small|--font-tiny`.
- Targets: `--hit` is the current minimum (40 px with a mouse, 44 px by touch, 48 px in the Table shell), `--chip` the height of
  filter chips (32, 44 and 48 px), `--mark` the leading slot of a row (40 px, 44 px in Table), `--touch` always 48 px.
- Motion: `--ease-out|--ease-in|--ease-in-out|--ease-spring`, `--dur-fast|--dur-normal|--dur-slow`, `--stagger`.

theme.css also gives headings, buttons, fields, `fieldset`, `summary` and checkboxes their look through `:where()`, so feature
CSS only covers layout and what is really different.

**Primitives** (`import { … } from "../../core/ui/index.js"`): `Icon` + `entityIcon(type)`, `Button`, `IconButton`, `Stepper`,
`PageHeader`, `Mark`, `Card` + `CardGrid`, `ViewToggle` + `useViewMode(pageKey)`, `EmptyState`, `useToast()` (provider is in the
shell), `Skeleton`/`SkeletonCard`, `Badge`/`Chip`, `ConfirmDialog`/`useConfirm()`, `Sortable`/`useSortable`/`DragHandle`/`arrayMove`,
`ThemeToggle`/`useTheme`. Each file starts with a usage comment. Shared classes: `.ui-field` (label above its control),
`.ui-segmented`, `.ui-rows`.

**Rules.**
- Use the primitives before writing new markup: one `PageHeader` per page (title, tabs and actions on one line), `EmptyState` for
  empty lists, `useConfirm` instead of `window.confirm`, `Toast` for transient confirmations (keep blocking errors inline).
- Every row or card that stands for an entry starts with one `Mark`: its photo, or its type icon when there is no photo or it
  cannot load. Never both, and always the same size, so names start on one line. `entityMark(entity)` and
  `entityMeta(type, place)` (`features/world/EntityRow.tsx`) give the mark and the second line, which names the type.
  On its own page the photo is in the header, opens whole in place, and is left out of the notes (`withoutImage`).
- No raw colours, shadows or durations in feature CSS: tokens only. Entity colour = `--entity-<type>`, icon = `entityIcon(type)`.
- Icons only through `<Icon name=…>`; decorative by default, pass `label` when the icon is the only content. New icons:
  add a line to `core/ui/generate-icons.mjs` and rerun it (path data only, ~60 B gzip each; it ships in the initial bundle).
- Motion: opacity/transform only, use the `anim-*` utilities or motion tokens; nothing animates continuously except
  loading skeletons; `prefers-reduced-motion: reduce` disables it all (handled globally in theme.css).
- Text: only what the user acts on, each fact once per page. No sublabels, eyebrows, all caps or `·`/`|` separators;
  secondary explanations go in `title`/tooltips. One term per concept (map "marker", world "entry").
- One primary button per view. `Badge` only for an exception to notice; plain metadata is plain text. No counts in chips.
- Separate with space first, then with one step of surface tone; a hairline only between table rows. Panels are not nested.
  No coloured side borders, glows, textures or decorative gradients.
- Lists of links use `.ui-rows` or `Card interactive` + `.ui-card-link`: the whole row is the target, and the chevron at its end
  shows it before hovering.
- A menu is `<details class="is-menu">` (add `is-actions` to close it after a choice): `core/ui/menus.ts` closes it on an outside
  press, on Escape, or when another one opens.
- Filters and tabs live in the URL (`map`, `pins`, `q`, `types`, `scope`). Dialogs are never opened from dialogs.
- No `backdrop-filter`, no large images for decoration, no webfonts (tablet budget and offline table).
- Interactive targets ≥ `var(--hit)`; filter chips ≥ `var(--chip)`. Drag interactions must keep a keyboard path (`useSortable`
  provides one).

## Budgets (reference tablet: Redmi Pad SE, 11" 1920×1200, Snapdragon 680, 4 GB RAM, Chrome)
- Initial JS ≤ 120 KB gzip (reported by `npm run build`); every feature and the Castellano catalogue lazy-loaded.
- Book data on the tablet: preprocessed and compressed, target ≤ 40 MB, never the raw 120 MB JSON.
- Interaction response ≤ 100 ms; search results ≤ 300 ms on the tablet.
- Map images tiled when larger than 4096 px on either side.

## Delivery
Work on a branch in its own worktree and merge into `main` with: what it does, how to test it, what is pending.
Before merging: `npm run check` green, `npm run build` within budget and the e2e suite (`e2e/`, `npm test`) green.

## Product rule: DM territory vs player territory
The app is the Dungeon Master's tool. Players manage their own characters.
- **Player territory (do not manage):** PC hit points outside combat, spell slots, hit dice, class resources, personal inventory, death saves, levelling up, character sheets. PC records stay a light reference the DM types once: name, player, AC, passives, languages, goals and an optional combat sheet (max HP, initiative bonus, speed, saves, spell save DC, combat notes) copied into combat.
- **DM territory (manage fully):** the world (places, NPCs, factions, shops and their stock), monsters and encounters, the calendar, faction clocks and consequences, sessions (prep, revealed secrets, timed log, outcome), and rewards the DM grants (XP awards, treasure found, prices agreed).
- **Party-wide events are DM actions** (long rest, short rest, travel, XP/treasure award): the app records them, advances time and the world, and logs them to the session — it never applies per-PC bookkeeping (no HP/slot restoration).
- In combat, PCs need initiative and AC; their HP is optional and informational.
