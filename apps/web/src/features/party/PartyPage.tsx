import { Link, useSearchParams } from "react-router-dom";
import { ABILITIES, type EntityOf } from "@dmsp/shared";
import { useCurrentCampaign } from "../../core/campaign-scope.js";
import { t } from "../../core/i18n.js";
import { Badge, Chip, EmptyState, PageHeader, Skeleton } from "../../core/ui/index.js";
import { useEntities } from "../sessions/journal-ui.js";
import { entitiesPath, worldUrl } from "../world/requests.js";
import { sortParty, signed, type PartySort } from "./party.js";
import "../world/world.css";
import "./party.css";

type Pc = EntityOf<"pc">;

/** DM reference sheet of every active PC at a glance. Read-only: players keep their own sheets. */
function PartyPage({ table }: { table: boolean }) {
  const { campaignId, campaign } = useCurrentCampaign();
  return <section className={"world-feature party" + (table ? " is-table" : "")}>
    <PageHeader icon="users" title={t("party.title")} eyebrow={campaign?.name} subtitle={t("party.hint")} />
    {campaignId ? <Party key={campaignId} campaignId={campaignId} table={table} />
      : <EmptyState icon="campaigns" title={t("campaigns.choose")} />}
  </section>;
}

function Party({ campaignId, table }: { campaignId: string; table: boolean }) {
  const [query, setQuery] = useSearchParams();
  const sort: PartySort = query.get("sort") === "perception" ? "perception" : "name";
  const result = useEntities(campaignId, entitiesPath(campaignId), "pc");
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data) return <Skeleton />;
  const pcs = sortParty((result.data as Pc[]).filter(pc => pc.type === "pc" && pc.data.active !== false), sort);
  if (!pcs.length) return <EmptyState icon="users" title={t("party.empty")} action={!table
    ? <Link className="ui-button ui-primary" to={worldUrl(campaignId)}>{t("nav.world")}</Link> : undefined} />;
  const dash = "—";
  return <>
    <div className="world-row party-tools">
      <span>{t("party.sortBy")}</span>
      {(["name", "perception"] as const).map(key => <Chip key={key} icon="sort" selected={sort === key} onClick={() => setQuery(previous => {
        const next = new URLSearchParams(previous);
        if (key === "name") next.delete("sort");
        else next.set("sort", key);
        return next;
      }, { replace: true })}>{t(key === "name" ? "world.field.name" : "party.passivePerception")}</Chip>)}
      {result.offline && <Badge tone="info" icon="info">{t("journal.offline")}</Badge>}
    </div>
    <div className="party-table-wrap">
      <table className="party-table">
        <thead><tr>
          <th scope="col">{t("world.type.pc")}</th>
          <th scope="col"><abbr title={t("world.field.ac")}>{t("combat.ac")}</abbr></th>
          <th scope="col">{t("party.hp")}</th>
          <th scope="col">{t("world.field.speed")}</th>
          <th scope="col" aria-sort={sort === "perception" ? "descending" : undefined}>
            <abbr title={t("party.passivePerception")}>{t("party.pp")}</abbr></th>
          <th scope="col"><abbr title={t("party.passiveInsight")}>{t("party.pins")}</abbr></th>
          <th scope="col"><abbr title={t("party.passiveInvestigation")}>{t("party.pinv")}</abbr></th>
          <th scope="col">{t("world.field.saves")}</th>
          <th scope="col"><abbr title={t("world.field.spellSaveDc")}>{t("party.dc")}</abbr></th>
          <th scope="col">{t("party.languages")}</th>
          <th scope="col">{t("party.notes")}</th>
        </tr></thead>
        <tbody>{pcs.map(pc => {
          const { data } = pc;
          const saves = ABILITIES.filter(key => data.saves[key] !== undefined);
          return <tr key={pc.id}>
            <th scope="row">
              <Link to={worldUrl(campaignId, pc.id, table)} className="party-name">{pc.name}</Link>
              <small>{[data.player, [data.race, data.className].filter(Boolean).join(" "), data.className || data.race ? t("party.level").replace("{level}", String(data.level)) : ""]
                .filter(Boolean).join(" · ")}</small>
            </th>
            <td className="party-number party-strong">{data.ac ?? dash}</td>
            <td className="party-number">{data.maxHp ?? dash}</td>
            <td>{data.speed || dash}</td>
            <td className="party-number party-strong">{data.passives.perception ?? dash}</td>
            <td className="party-number">{data.passives.insight ?? dash}</td>
            <td className="party-number">{data.passives.investigation ?? dash}</td>
            <td className="party-saves">{saves.length ? saves.map(key => <span key={key}>{t(`world.field.${key}`)} {signed(data.saves[key]!)}</span>) : dash}</td>
            <td className="party-number">{data.spellSaveDc ?? dash}</td>
            <td>{data.languages.join(", ") || dash}</td>
            <td className="party-notes">{data.combatNotes || dash}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {!table && <p className="party-edit-hint">{t("party.editHint")}</p>}
  </>;
}

export function ManageParty() { return <PartyPage table={false} />; }
export function TableParty() { return <PartyPage table />; }
