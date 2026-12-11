# Demo campaign seed

Creates **"Campaña de ejemplo"**, a small campaign in Spanish that shows every feature of the app once, all linked
together. Use it as a visual guide to what a finished campaign looks like. Names are deliberately plain ("Ciudad 1",
"PNJ Villano", "Facción 3", "Misión 1") so it is easy to see how the entries connect.

Everything is created through the server's HTTP API, the same routes the web app uses. The script needs no private
data. Book content is referenced by name and slug only, for example `spell/fireball|phb`.

## Run it

Start the server (`npm run dev` or `npm run dev:server`), then from the repository root:

```powershell
npm run seed:demo                       # refuses if "Campaña de ejemplo" already exists
npm run seed:demo -- --replace          # deletes the old demo (soft delete, like the app does) and creates it again
npm run seed:demo -- --url http://localhost:4317 --backup C:/path/to/dmscreen-data/app.sqlite
```

`--backup` copies the live database first, using SQLite's online backup, to
`<database folder>/backups/app-before-demo-<time>.sqlite`. The script only creates the demo campaign and, with
`--replace`, deletes earlier demo campaigns. It never touches other campaigns.

Without book data (`book.sqlite`), the seed still works. Book links show as missing, and the monster gets a minimal
stat block instead of a copy of the book wolf.

## What it contains

| Feature | In the demo |
| --- | --- |
| Places | Región 1 › Ciudad 1 (Templo 1, Cuartel 1, Taberna 1, Herrería 1), Pueblo 1, Bosque 1, Ruinas 1, Mazmorra 1 › Sala 1, Sala 2, Cámara oculta. Zone profiles have biome, danger, wealth, dominant faction, name culture and zone tables. |
| Maps | A world map with markers linked to places, a party marker, a note marker, and two child maps (Ciudad 1 and Mazmorra 1). The dungeon map has a hidden marker. |
| NPCs | Race, profession, faction, home, motivation, quirk, voice and `statsRef` to book creatures. Spells are set on PNJ Maga, PNJ Sacerdotisa and PNJ Villano. Several NPCs have dated events. PNJ Antiguo alcalde is dead. PNJ Villano has a portrait. PNJ Pastor was improvised during session 1. |
| Factions | Three factions with ranks, relations, attitude toward the party, members, a founding date and a progress clock. |
| Shops | Taberna 1 has a menu, stock and a hidden line (DC 15). Herrería 1 sells book items. A sale is recorded in session 1. |
| Items, monster, threat | Book and homebrew items held by NPCs or kept in a room. Lobo de la niebla is a modified copy of the book wolf. Amenaza 1 has steps, a deadline and the "Ritual de la Llama" clock. |
| Documents | Misión 1 and Misión 2 are quests, because the app has no quest type, so they use documents tagged `misión`. Carta del villano is a handout. |
| PCs | Four light reference sheets with AC, HP, initiative, saves, passives, languages and goals. |
| Mentions | Bodies mention other entries (`@[…](entity:…)`) and the book, for example Fireball, Wolf and Frightened. They also embed roll tables and link prepared combats. |
| Tables | Encuentros en Bosque 1 references Tesoros menores via `[[…]]`. Rumores de Taberna 1. |
| Calendar | Twelve months of 30 days, starting on 10 Marzo 1000. Travel from Pueblo 1 to Bosque 1 rolls weather and watch checks, advances a clock and reaches "Feria de Pueblo 1". A long rest follows. |
| Sessions | Session 1 is played. It has notes, revealed clues, loot, an improvised NPC, a finished combat and a closing outcome. Its unrevealed clue is carried to session 2. Session 2 is prepared, with all eight prep steps, a cast and two linked prepared combats. Session 3 is a draft. |
| Combats | Bandidos en el camino is finished. Emboscada en Bosque 1 includes a campaign monster and a reinforcement that is waiting to join. Combate en Sala 2 includes PNJ Villano. Both prepared combats include the PCs. |

## Files

- `content.ts` holds the campaign content as plain data, keyed by stable names. Fresh UUIDs are generated on every run.
- `seed.ts` sends that content through the API. `cli.ts` is the command line.
- `assets/*.svg` are the hand-written map and portrait sources. `assets/*.png` are the rendered files the seed uploads.
  To regenerate them after editing an SVG, run `node tools/seed-demo/assets/render.mjs`. This uses Playwright from
  `e2e/` with `DMSP_E2E_BROWSER=msedge` by default.

```powershell
npx vitest run tools/seed-demo                   # seeds an in-memory server and checks the result
npx tsc --project tools/seed-demo/tsconfig.json
```
