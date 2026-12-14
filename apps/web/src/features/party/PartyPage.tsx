import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ABILITIES, type EntityOf } from "@dmsp/shared";
import { useCurrentCampaign } from "../../core/campaign-scope.js";
import { t } from "../../core/i18n.js";
import { Badge, Button, Card, Chip, EmptyState, PageHeader, Skeleton } from "../../core/ui/index.js";
import { useDice } from "../reference/dice/index.js";
import { useEntities } from "../sessions/journal-ui.js";
import { entitiesPath, worldUrl } from "../world/requests.js";
import { evaluatePassiveCheck, sortParty, signed, type CheckOutcome, type PartySort, type PassiveSkill } from "./party.js";
import "../world/world.css";
import "./party.css";

type Pc = EntityOf<"pc">;
const passiveSkills: PassiveSkill[] = ["perception", "insight", "investigation"];
const presetDcs = [10, 12, 15, 18] as const;

function pcSubtitle(data: Pc["data"]) {
  return [
    data.player,
    [data.race, data.className].filter(Boolean).join(" "),
    data.className || data.race ? t("party.level").replace("{level}", String(data.level)) : "",
  ].filter(Boolean).join(" · ");
}

function outcomeTone(outcome: CheckOutcome) {
  return outcome === "pass" ? "ok" : outcome === "fail" ? "danger" : "neutral";
}

function outcomeLabel(outcome: CheckOutcome) {
  return t(outcome === "pass" ? "party.checkPass" : outcome === "fail" ? "party.checkFail" : "party.checkUnknown");
}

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
  const dice = useDice();
  const sort: PartySort = query.get("sort") === "perception" ? "perception" : "name";
  const [skill, setSkill] = useState<PassiveSkill>("perception");
  const [dcText, setDcText] = useState("");
  const result = useEntities(campaignId, entitiesPath(campaignId), "pc");
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!result.data) return <Skeleton />;
  const pcs = sortParty((result.data as Pc[]).filter(pc => pc.type === "pc" && pc.data.active !== false), sort);
  if (!pcs.length) return <EmptyState icon="users" title={t("party.empty")} action={!table
    ? <Link className="ui-button ui-primary" to={worldUrl(campaignId)}>{t("nav.world")}</Link> : undefined} />;
  const dash = "—";
  const parsedDc = dcText.trim() === "" ? undefined : Number(dcText);
  const activeDc = parsedDc !== undefined && Number.isInteger(parsedDc) && parsedDc >= 1 && parsedDc <= 40 ? parsedDc : undefined;
  const outcomes = activeDc !== undefined
    ? new Map(pcs.map(pc => [pc.id, evaluatePassiveCheck(pc.data.passives[skill], activeDc)]))
    : undefined;
  const passCount = outcomes ? [...outcomes.values()].filter(outcome => outcome === "pass").length : 0;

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
    <section className="party-check" aria-label={t("party.groupCheck")}>
      <div className="party-check-row">
        <span className="party-check-label">{t("party.groupCheck")}</span>
        <div className="party-check-group" role="group" aria-label={t("party.groupCheck")}>
          {passiveSkills.map(key => (
            <Chip key={key} selected={skill === key} onClick={() => setSkill(key)}>
              {t(`party.skill.${key}`)}
            </Chip>
          ))}
        </div>
        <div className="party-check-dcs">
          {presetDcs.map(dc => (
            <Chip key={dc} selected={activeDc === dc} onClick={() => setDcText(activeDc === dc ? "" : String(dc))}>
              {t("party.dc")} {dc}
            </Chip>
          ))}
          <label className="party-check-dc-input">
            <span className="sr-only">{t("party.checkDc")}</span>
            <input type="number" inputMode="numeric" min={1} max={40} placeholder={t("party.dc")}
              aria-label={t("party.checkDc")} value={dcText} onChange={event => setDcText(event.target.value)} />
          </label>
          <Button variant="ghost" icon="dice" onClick={() => {
            const rolled = dice.roll("1d20", `${t("party.groupCheck")} · ${t(`party.skill.${skill}`)}`);
            if (rolled) setDcText(String(rolled.total));
          }}>{t("party.secretRoll")}</Button>
          {activeDc !== undefined && <Button variant="ghost" onClick={() => setDcText("")}>{t("party.checkClear")}</Button>}
        </div>
        {activeDc !== undefined && <Badge tone={passCount > 0 ? "ok" : "danger"} className="party-check-summary">
          {t("party.checkSummary")
            .replace("{pass}", String(passCount))
            .replace("{total}", String(pcs.length))
            .replace("{dc}", String(activeDc))}
        </Badge>}
      </div>
    </section>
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
          const outcome = outcomes?.get(pc.id);
          return <tr key={pc.id} data-check={outcome}>
            <th scope="row">
              <div className="party-name-cell">
                <Link to={worldUrl(campaignId, pc.id, table)} className="party-name">{pc.name}</Link>
                {outcome && <Badge tone={outcomeTone(outcome)}>{outcomeLabel(outcome)}</Badge>}
              </div>
              <small>{pcSubtitle(data)}</small>
            </th>
            <td className="party-number party-strong">{data.ac ?? dash}</td>
            <td className="party-number">{data.maxHp ?? dash}</td>
            <td>{data.speed || dash}</td>
            <td className="party-number party-strong" data-active-skill={activeDc !== undefined && skill === "perception" ? true : undefined}>
              {data.passives.perception ?? dash}
            </td>
            <td className="party-number" data-active-skill={activeDc !== undefined && skill === "insight" ? true : undefined}>
              {data.passives.insight ?? dash}
            </td>
            <td className="party-number" data-active-skill={activeDc !== undefined && skill === "investigation" ? true : undefined}>
              {data.passives.investigation ?? dash}
            </td>
            <td className="party-saves">{saves.length ? saves.map(key => <span key={key}>{t(`world.field.${key}`)} {signed(data.saves[key]!)}</span>) : dash}</td>
            <td className="party-number">{data.spellSaveDc ?? dash}</td>
            <td>{data.languages.join(", ") || dash}</td>
            <td className="party-notes">{data.combatNotes || dash}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="party-cards" aria-label={t("party.title")}>
      {pcs.map(pc => {
        const { data } = pc;
        const saves = ABILITIES.filter(key => data.saves[key] !== undefined);
        const outcome = outcomes?.get(pc.id);
        const subtitle = pcSubtitle(data);
        return <Card key={pc.id} as="article" className="party-card" data-check={outcome}>
          <header className="party-card-head">
            <div className="party-card-title">
              <Link to={worldUrl(campaignId, pc.id, table)} className="party-name">{pc.name}</Link>
              {subtitle && <small>{subtitle}</small>}
            </div>
            {outcome && <Badge tone={outcomeTone(outcome)}>{outcomeLabel(outcome)}</Badge>}
          </header>
          <dl className="party-card-stats">
            <div><dt>{t("combat.ac")}</dt><dd className="party-strong">{data.ac ?? dash}</dd></div>
            <div><dt>{t("party.hp")}</dt><dd className="party-strong">{data.maxHp ?? dash}</dd></div>
            <div><dt>{t("world.field.speed")}</dt><dd>{data.speed || dash}</dd></div>
            <div><dt>{t("world.field.spellSaveDc")}</dt><dd>{data.spellSaveDc ?? dash}</dd></div>
          </dl>
          <dl className="party-card-passives">
            <div data-active-skill={activeDc !== undefined && skill === "perception" ? true : undefined}>
              <dt>{t("party.pp")}</dt><dd className="party-strong">{data.passives.perception ?? dash}</dd>
            </div>
            <div data-active-skill={activeDc !== undefined && skill === "insight" ? true : undefined}>
              <dt>{t("party.pins")}</dt><dd>{data.passives.insight ?? dash}</dd>
            </div>
            <div data-active-skill={activeDc !== undefined && skill === "investigation" ? true : undefined}>
              <dt>{t("party.pinv")}</dt><dd>{data.passives.investigation ?? dash}</dd>
            </div>
          </dl>
          <dl className="party-card-details">
            <div>
              <dt>{t("world.field.saves")}</dt>
              <dd className="party-saves">
                {saves.length ? saves.map(key => <span key={key}>{t(`world.field.${key}`)} {signed(data.saves[key]!)}</span>) : dash}
              </dd>
            </div>
            <div>
              <dt>{t("party.languages")}</dt>
              <dd>{data.languages.join(", ") || dash}</dd>
            </div>
            {data.combatNotes && <div className="party-card-notes">
              <dt>{t("party.notes")}</dt>
              <dd>{data.combatNotes}</dd>
            </div>}
          </dl>
        </Card>;
      })}
    </div>
    {!table && <p className="party-edit-hint">{t("party.editHint")}</p>}
  </>;
}

export function ManageParty() { return <PartyPage table={false} />; }
export function TableParty() { return <PartyPage table />; }
