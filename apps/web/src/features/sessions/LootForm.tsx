import { useState } from "react";
import { Link } from "react-router-dom";
import { formatMention, ROUTES } from "@dmsp/shared";
import { getLanguage, t } from "../../core/i18n.js";
import { Button, IconButton } from "../../core/ui/index.js";
import { newSessionId, type LootEntry } from "../../sync/index.js";
import type { Encounter } from "../combat/model.js";
import { coinUnits } from "../world/entityForm.js";
import { entitiesPath, sortedByName, worldUrl } from "../world/requests.js";
import { formatCp } from "./journal.js";
import { MentionText, useCampaignList, useEntities } from "./journal-ui.js";

type Coin = keyof typeof coinUnits;
const sources = ["encounter", "location", "shop", "other"] as const;

export function sourceHref(entry: LootEntry, campaignId: string, table = false) {
  if (!entry.sourceId) return undefined;
  if (entry.source === "encounter") {
    return (table ? "/table/combat?" : "/manage/combat?") + new URLSearchParams({ campaign: campaignId, encounter: entry.sourceId });
  }
  return worldUrl(campaignId, entry.sourceId, table);
}

/** Records one awarded item: what, how many, its value, where it came from and who took it. */
export function LootForm({ campaignId, table, onAdd, onCancel }: {
  campaignId: string; table?: boolean; onAdd: (entry: LootEntry) => unknown; onCancel?: () => void;
}) {
  const [item, setItem] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState<Coin>("gp");
  const [source, setSource] = useState<LootEntry["source"]>("encounter");
  const [sourceId, setSourceId] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [recipient, setRecipient] = useState("");
  const [recipientText, setRecipientText] = useState("");
  const path = entitiesPath(campaignId);
  const entities = useEntities(campaignId, path);
  const combats = useCampaignList<Encounter>(campaignId, "combats", ROUTES.combats.replace(":campaignId", campaignId));
  const all = entities.data ?? [];
  const pcs = sortedByName(all.filter(entity => entity.type === "pc" && entity.data.active !== false));
  const options: { id: string; name: string }[] = source === "encounter"
    ? [...combats.data ?? []].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : source === "other" ? [] : sortedByName(all.filter(entity => entity.type === source));
  const chosen = options.find(option => option.id === sourceId);
  const copper = value === "" ? null : Math.round(Number(value) * coinUnits[unit]);
  const valid = item.trim() && Number.isInteger(Number(quantity)) && Number(quantity) >= 1 &&
    (copper === null || (Number.isSafeInteger(copper) && copper >= 0));

  function submit() {
    if (!valid) return;
    const pc = pcs.find(entity => entity.id === recipient);
    const entry: LootEntry = {
      id: newSessionId(), at: new Date().toISOString(), item: item.trim(), quantity: Number(quantity), valueCp: copper,
      source, sourceId: chosen?.id ?? null, sourceLabel: (chosen?.name ?? sourceText.trim()).slice(0, 200),
      recipient: pc ? formatMention(pc.name, { kind: "entity", id: pc.id })
        : recipient === "other" ? recipientText.trim().slice(0, 500) : "",
    };
    onAdd(entry);
    setItem("");
    setQuantity("1");
    setValue("");
  }

  return <form className="world-stack loot-form" onSubmit={event => { event.preventDefault(); submit(); }}>
    <div className="world-fields">
      <label className="world-field">{t("loot.item")}
        <input required maxLength={500} value={item} onChange={event => setItem(event.target.value)} />
      </label>
      <label className="world-field">{t("loot.quantity")}
        <input type="number" min={1} max={1000000} required value={quantity} onChange={event => setQuantity(event.target.value)} />
      </label>
      <label className="world-field">{t("loot.value")}
        <input type="number" min={0} step={1 / coinUnits[unit]} value={value} onChange={event => setValue(event.target.value)} />
      </label>
      <label className="world-field">{t("world.priceUnit")}
        <select value={unit} onChange={event => setUnit(event.target.value as Coin)}>
          {(Object.keys(coinUnits) as Coin[]).map(coin => <option key={coin} value={coin}>{t(`world.priceUnit.${coin}`)}</option>)}
        </select>
      </label>
    </div>
    <div className="world-fields">
      <label className="world-field">{t("loot.source")}
        <select value={source} onChange={event => { setSource(event.target.value as LootEntry["source"]); setSourceId(""); }}>
          {sources.map(kind => <option key={kind} value={kind}>{t(`loot.source.${kind}`)}</option>)}
        </select>
      </label>
      {source === "other"
        ? <label className="world-field">{t("loot.from")}
          <input maxLength={200} value={sourceText} onChange={event => setSourceText(event.target.value)} />
        </label>
        : <label className="world-field">{t("loot.from")}
          <select value={sourceId} onChange={event => setSourceId(event.target.value)}>
            <option value="">{t("loot.unspecified")}</option>
            {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>}
      <label className="world-field">{t("loot.recipient")}
        <select value={recipient} onChange={event => setRecipient(event.target.value)}>
          <option value="">{t("loot.party")}</option>
          {pcs.map(pc => <option key={pc.id} value={pc.id}>{pc.name}</option>)}
          <option value="other">{t("loot.otherRecipient")}</option>
        </select>
      </label>
      {recipient === "other" && <label className="world-field">{t("loot.recipientName")}
        <input maxLength={500} value={recipientText} onChange={event => setRecipientText(event.target.value)} />
      </label>}
    </div>
    <div className="world-row">
      <Button type="submit" variant="primary" icon="gem" disabled={!valid}>{t("loot.add")}</Button>
      {onCancel && <Button onClick={onCancel}>{t("world.cancel")}</Button>}
      {!table && <small>{t("loot.hint")}</small>}
    </div>
  </form>;
}

/** Awarded items of one session; `onRemove` is omitted when the session is closed. */
export function LootList({ entries, campaignId, table, onRemove }: {
  entries: readonly LootEntry[]; campaignId: string; table?: boolean; onRemove?: (id: string) => void;
}) {
  if (!entries.length) return <p className="loot-empty">{t("loot.none")}</p>;
  return <ul className="loot-list">{entries.map(entry => {
    const href = sourceHref(entry, campaignId, table);
    return <li key={entry.id}>
      <span className="loot-item"><MentionText text={entry.item} campaignId={campaignId} table={table} />
        {entry.quantity > 1 && <> × {entry.quantity}</>}</span>
      {entry.valueCp !== null && <span className="loot-value">{formatCp(entry.valueCp, getLanguage())}</span>}
      <span className="loot-meta">
        {t(`loot.source.${entry.source}`)}{entry.sourceLabel && <> · {href ? <Link to={href}>{entry.sourceLabel}</Link> : entry.sourceLabel}</>}
        {" → "}{entry.recipient ? <MentionText text={entry.recipient} campaignId={campaignId} table={table} /> : t("loot.party")}
      </span>
      {onRemove && <IconButton icon="delete" label={t("loot.remove").replace("{item}", entry.item)} onClick={() => onRemove(entry.id)} />}
    </li>;
  })}</ul>;
}
