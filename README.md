# DM Screen Plus

Personal Dungeon Master tool for sandbox D&D 5e (2014) campaigns: build the world on a PC, run the game from a tablet.

This repository contains **code only**. Book data and campaigns are private and live outside the repo.

## Setup
1. Node 22+.
2. Get the 5e.tools data folder locally (outside this repo) and copy `.env.example` to `.env`, pointing `FIVETOOLS_DATA_DIR` at it.
3. `npm install`
4. `npm run dev` → server on `:4317`, web on `:5173` (reachable from the tablet on the same network).

`npm run check` runs typecheck and tests.

See [docs/CONTRACTS.md](docs/CONTRACTS.md) for architecture, contracts and contribution rules.
