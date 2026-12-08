# Contracts (wave 0)

Shared rules every agent works against. Only the integrator changes `packages/shared` or this file.

## Stack
- npm workspaces monorepo, TypeScript strict, Node ≥ 22.
- `apps/server`: Fastify 5 + SQLite (better-sqlite3). `apps/web`: React 18 + Vite 6 + React Router 6.
- `packages/shared`: zod schemas and types used by both sides. Tests: Vitest (`*.test.ts` next to the code).
- `npm run dev` starts both; `npm run check` = typecheck + tests (must pass before any delivery).

## Data contracts (`packages/shared`)
| File | Contract |
| --- | --- |
| `sync.ts` | `SyncFields` on every synced record: client UUID, `createdAt`, `updatedAt`, `version`, soft `deletedAt`. Change log with monotonically increasing `seq`. |
| `entities.ts` | `Campaign`, `Entity` (discriminated by `type`: location, shop, npc, faction, item, monster, threat, pc, document) with type-specific `data`; `parentId` builds the place hierarchy. `NameCulture` with used names. |
| `mentions.ts` | Mentions in Markdown bodies: `@[Label](entity:<uuid>)` and `@[Label](5e:<bookRef>)`. |
| `zones.ts` | `ZoneProfile` (biome, danger, wealth, civilization, dominant faction, name culture, tone, tables) and `resolveZoneProfile` inheritance. Every generator reads its parameters from here. |
| `data5e.ts` | `BookRecord` (normalized 5e.tools record, original kept in `raw`), `BookRef` = `<kind>/<slug>\|<source>`, edition rule `isAllowedSource` (published before 2024-09-01). |
| `api.ts` | Base `/api/v1`, error shape, cursor pages, optimistic concurrency (409 `version_conflict`), route prefix per feature (`ROUTES`). |

## Database
- Migrations in `apps/server/src/db/migrations.ts`, tracked with `PRAGMA user_version`. Append, never edit a merged one.
- Every synced table has the sync columns; every write calls `recordChange` in the same transaction.
- Entity type-specific fields live in the JSON `data` column.

## Folder ownership
| Agent | Owns |
| --- | --- |
| Integrator (A0) | repo root, `packages/shared`, `apps/*/src/core`, `apps/server/src/db`, `docs/` |
| D1 Data 5e | `packages/data-5e` |
| D2 Renderer | `packages/render-5e` |
| D3 Reference | `apps/*/src/features/reference` |
| M1 World server | `apps/server/src/features/world` |
| M2 World UI | `apps/web/src/features/world` |
| P1 Map | `apps/*/src/features/map` |
| G1–G3 Generators | `packages/generators/*`, `apps/*/src/features/{tables,encounters,generate}` |
| C1 Combat | `apps/*/src/features/combat` |
| S1 Sessions | `apps/*/src/features/sessions` |
| I1 Notion import | `tools/import-notion` |
| T1 Sync / T2 Table mode | `apps/*/src/sync`, `apps/web/src/table-mode` |
| V1 Living world | `apps/*/src/features/world-clock` |
| IA1 AI | `packages/ai`, `apps/*/src/features/ai` |
| Q1 QA | `e2e/` |

A feature registers server routes as a Fastify plugin under its `ROUTES` prefix, and web routes by replacing
its `Placeholder` in `apps/web/src/main.tsx` (the only shared file features may touch, one line each).
New migrations: send the SQL to the integrator.

## Privacy (public repo)
- Never commit book data, campaign data, Notion exports or keys. Paths come from `.env` (`FIVETOOLS_DATA_DIR`, `APP_DATA_DIR`), see `.env.example`.
- Tests and fixtures use **SRD 5.1 content only** (CC-BY-4.0), never non-SRD book text or the user's campaign.

## UI
- UI language English; every string goes through `t()` in `apps/web/src/core/i18n.ts`.
- Colours and sizes only from the tokens in `apps/web/src/core/theme.css`.
- Two modes: `/manage/*` (PC, sidebar) and `/table/*` (tablet, bottom tab bar, `--touch` targets).

## Budgets (reference tablet: Redmi Pad SE, 11" 1920×1200, Snapdragon 680, 4 GB RAM, Chrome)
- Initial JS ≤ 300 KB gzip in table mode; every feature lazy-loaded.
- Book data on the tablet: preprocessed and compressed, target ≤ 40 MB, never the raw 120 MB JSON.
- Interaction response ≤ 100 ms; search results ≤ 300 ms on the tablet.
- Map images tiled when larger than 4096 px on either side.

## Delivery
Branch `ola-N/<agent>` in its own worktree → PR with: what it does, how to test it, what is pending,
assumptions about other agents. `npm run check` green.
