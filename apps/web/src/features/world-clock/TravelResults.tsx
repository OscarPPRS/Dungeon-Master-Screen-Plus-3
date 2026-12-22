import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { encounterCombat, type GeneratedEncounter } from "@dmsp/generators";
import { ROUTES, type EntityOf } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { Badge, Button, useToast } from "../../core/ui/index.js";
import { pcCombatant } from "../combat/model.js";
import { freshRecord } from "../map/requests.js";
import { entitiesPath, errorText, save, useRequest } from "../world/requests.js";

export type TravelRolls = {
  zoneId: string;
  weather: { date: string; text: string }[];
  checks: { watches: number; chance: number; die: number; total: number } | null;
  encounters: { day: number; watch: number; roll: number; label: string }[];
};

type Suggestion =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready" | "ignored"; data: GeneratedEncounter }
  | { status: "accepted"; data: GeneratedEncounter; combatId: string };

/** Weather and watch-check results of a travel; encounters can be accepted as prepared combats or ignored. */
export default function TravelResults({ campaignId, travel, done }: { campaignId: string; travel: TravelRolls; done: () => void }) {
  const table = useLocation().pathname.startsWith("/table");
  const navigate = useNavigate();
  const toast = useToast();
  const pcs = useRequest<EntityOf<"pc">[]>(travel.encounters.length ? entitiesPath(campaignId) + "?type=pc" : null, 0, true);
  const party = (pcs?.data ?? []).filter(pc => pc.type === "pc" && pc.data.active);
  const [suggestions, setSuggestions] = useState<Suggestion[]>(() => travel.encounters.map(() => ({ status: "loading" })));
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const combatPath = ROUTES.combats.replace(":campaignId", campaignId);
  const combatUrl = (id: string) => (table ? "/table/combat?" : "/manage/combat?") + new URLSearchParams({ campaign: campaignId, encounter: id });
  const update = (index: number, value: Suggestion) =>
    setSuggestions(previous => previous.map((item, position) => position === index ? value : item));

  useEffect(() => {
    if (started.current || !pcs || !travel.encounters.length) return;
    started.current = true;
    const levels = party.length ? party.slice(0, 80).map(pc => pc.data.level) : [3, 3, 3, 3];
    void (async () => {
      for (const [index] of travel.encounters.entries()) {
        try {
          const data = await save<GeneratedEncounter>(ROUTES.generate.replace(":campaignId", campaignId) + "/encounter", {
            zoneId: travel.zoneId, partySize: levels.length, partyLevel: levels[0], partyLevels: levels,
            count: 1 + Math.floor(Math.random() * 4),
          });
          update(index, { status: "ready", data });
        } catch (reason) {
          update(index, { status: "error", message: errorText(reason) });
        }
      }
    })();
  });

  async function accept(index: number) {
    const suggestion = suggestions[index];
    const encounter = travel.encounters[index];
    if (busy || suggestion?.status !== "ready" || !suggestion.data.creature || !encounter) return;
    setBusy(true);
    try {
      const { creature, count } = suggestion.data;
      const id = freshRecord().id;
      const payload = encounterCombat(id, creature, count, creature.hp ?? 1, () => freshRecord().id);
      await save(combatPath, {
        ...payload, name: (creature.name + ", " + encounter.label).slice(0, 120),
        combatants: [...payload.combatants, ...party.map(pcCombatant)],
      });
      update(index, { status: "accepted", data: suggestion.data, combatId: id });
      toast.success(t("encounters.sentToCombat"), { action: { label: t("encounters.open"), onClick: () => navigate(combatUrl(id)) } });
    } catch (reason) {
      toast.error(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return <section className="world-stack travel-results" aria-label={t("travel.results")}>
    {travel.weather.length > 0 && <>
      <h4>{t("travel.weather")}</h4>
      <ul className="world-dates">{travel.weather.map(day => <li key={day.date}><strong>{day.date}</strong>: {day.text}</li>)}</ul>
    </>}
    {travel.checks && <>
      <h4>{t("travel.checks")}</h4>
      <p className="world-muted">{t("travel.checksSummary").replace("{chance}", String(travel.checks.chance))
        .replace("{die}", String(travel.checks.die)).replace("{total}", String(travel.checks.total))
        .replace("{count}", String(travel.encounters.length))}</p>
      <ul className="world-stack travel-encounters">{travel.encounters.map((encounter, index) => {
        const suggestion = suggestions[index]!;
        const creature = "data" in suggestion ? suggestion.data.creature : null;
        return <li key={index} className="world-row">
          <span className="world-muted">{encounter.roll}</span>
          <span><strong>{encounter.label}</strong>{": "}
            {suggestion.status === "loading" ? t("world.loading")
              : suggestion.status === "error" ? suggestion.message
              : creature ? `${suggestion.data.count} × ${creature.name} (CR ${creature.cr})` : t("travel.noCreature")}
          </span>
          {suggestion.status === "ready" && <>
            <Button variant="primary" disabled={busy || !creature} onClick={() => void accept(index)}>{t("travel.accept")}</Button>
            <Button disabled={busy} onClick={() => update(index, { ...suggestion, status: "ignored" })}>{t("travel.ignore")}</Button>
          </>}
          {suggestion.status === "accepted" && <Button onClick={() => navigate(combatUrl(suggestion.combatId))}>{t("encounters.open")}</Button>}
          {suggestion.status === "ignored" && <Badge>{t("travel.ignored")}</Badge>}
        </li>;
      })}</ul>
    </>}
    <div className="world-row"><Button variant="primary" onClick={done}>{t("travel.done")}</Button></div>
  </section>;
}
