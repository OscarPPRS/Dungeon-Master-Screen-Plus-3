import { formatTableEmbed } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { useAvailableTables } from "../tables/requests.js";

/** Pick a custom random table to embed in a note as `@[Name](table:<id>)` (rendered as a roll button). */
export function TableEmbedPicker({ campaignId, onInsert }: { campaignId: string; onInsert: (embed: string) => void }) {
  const tables = useAvailableTables(campaignId);
  return <label className="world-field">{t("tables.embed")}
    <select autoFocus value="" disabled={tables.loading} onChange={event => {
      const table = tables.items.find(item => item.id === event.target.value);
      if (table) onInsert(formatTableEmbed(table.name, table.id));
    }}>
      <option value="">{tables.loading ? t("world.loading") : tables.items.length ? t("world.choose") : t("tables.empty")}</option>
      {tables.items.map(table => <option key={table.id} value={table.id}>{table.name}</option>)}
    </select>
    {tables.error && <span role="alert">{tables.error}</span>}
  </label>;
}
