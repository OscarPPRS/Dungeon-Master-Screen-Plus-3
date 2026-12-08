/**
 * All UI strings live here (UI language: English). Features add their own keys under their prefix.
 * Usage: t("app.title").
 */
const en = {
  "app.title": "DM Screen Plus",
  "mode.choose": "Choose a mode",
  "mode.manage": "Manage",
  "mode.manage.hint": "Build the world and prepare sessions (PC)",
  "mode.table": "Table",
  "mode.table.hint": "Run the game (tablet)",
  "nav.campaigns": "Campaigns",
  "nav.world": "World",
  "nav.map": "Map",
  "nav.sessions": "Sessions",
  "nav.generators": "Generators",
  "nav.reference": "Reference",
  "nav.combat": "Combat",
  "nav.notes": "Notes",
  "status.server": "Server",
  "status.online": "online",
  "status.offline": "offline",
  "placeholder.soon": "Coming in a later wave.",
} as const;

export type MessageKey = keyof typeof en;

export function t(key: MessageKey): string {
  return en[key];
}
