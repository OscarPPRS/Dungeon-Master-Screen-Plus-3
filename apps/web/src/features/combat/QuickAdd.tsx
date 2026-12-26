import { useState } from "react";
import { ROUTES, type BookRecord, type EntityOf } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { Button, Chip, Icon, IconButton } from "../../core/ui/index.js";
import { freshRecord } from "../map/requests.js";
import { bookError, requestBook, useBookRequest } from "../reference/useBookRequest.js";
import {
  ROSTER_LIMIT, addCombatants, combatantTemplate, creatureCombatants, creatureTemplate, type CreatureTemplate, type Encounter,
} from "./model.js";
import { joinMessage } from "./CombatActions.js";

export type Apply = (change: (before: Encounter) => Encounter, message?: string | ((before: Encounter, next: Encounter) => string)) => Promise<boolean>;
type Result = Pick<BookRecord, "ref" | "source" | "name"> & { alias?: string; facets?: Record<string, unknown> };
type Option = { key: string; name: string; meta: string; template: () => Promise<CreatureTemplate> };

const fractions: Record<string, string> = { "0.125": "1/8", "0.25": "1/4", "0.5": "1/2" };

/** "CR 1/4" from a facet number (0.25) or a 5e.tools cr field ("1/4" or { cr: "1/4" }). */
function challenge(value: unknown) {
  const cr = value && typeof value === "object" ? Reflect.get(value, "cr") : value;
  if (typeof cr === "number") return t("combat.cr") + " " + (fractions[String(cr)] ?? String(cr));
  return typeof cr === "string" && cr ? t("combat.cr") + " " + cr : "";
}

const join = (...parts: unknown[]) => parts.filter(part => typeof part === "string" && part).join(", ");

async function bookTemplate(ref: string, name?: string) {
  const { data } = await requestBook<BookRecord>(ROUTES.book + "/record?" + new URLSearchParams({ ref }));
  return creatureTemplate(name ?? data.name, data.raw, { ref: data.ref });
}

/** Campaign monsters keep their own stat block; missing fields fall back to the book creature they copy. */
async function monsterTemplate(monster: EntityOf<"monster">) {
  const { baseRef, statblock } = monster.data;
  const ref = baseRef?.startsWith("creature/") ? baseRef : undefined;
  let base: unknown;
  if (ref) base = await requestBook<BookRecord>(ROUTES.book + "/record?" + new URLSearchParams({ ref }))
    .then(({ data }) => data.raw, () => undefined);
  const raw = { ...(base && typeof base === "object" ? base : {}), ...statblock };
  return creatureTemplate(monster.name.trim() || monster.id, raw, { ref, entityId: monster.id });
}

function monsterMeta(monster: EntityOf<"monster">) {
  const template = creatureTemplate(monster.name, monster.data.statblock);
  return join(t("combat.campaignMonster"), challenge(monster.data.statblock.cr),
    template.stats.ac !== undefined ? t("combat.ac") + " " + template.stats.ac : "",
    template.hp !== undefined ? t("combat.hp") + " " + template.hp : "");
}

/**
 * One search box for the fight: campaign monsters and book creatures appear as tappable rows with a quantity stepper.
 * "Add" loads the stat block and adds N numbered combatants with HP, AC, XP and rolled initiative at once.
 */
export function QuickAdd({ encounter, monsters, apply }: { encounter: Encounter; monsters: EntityOf<"monster">[]; apply: Apply }) {
  const [query, setQuery] = useState("");
  const [rollHp, setRollHp] = useState(false);
  const [groupInitiative, setGroupInitiative] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const text = query.trim();
  const params = new URLSearchParams({ q: text, kind: "creature", limit: "12" });
  const search = useBookRequest<{ items: Result[] }>(text ? ROUTES.book + "/search?" + params : null, 180, true);
  const room = ROSTER_LIMIT - encounter.combatants.length;
  const lower = text.toLowerCase();

  const campaign: Option[] = monsters.filter(monster => !lower || monster.name.toLowerCase().includes(lower)).slice(0, 8)
    .map(monster => ({ key: "entity:" + monster.id, name: monster.name, meta: monsterMeta(monster),
      template: () => monsterTemplate(monster) }));
  const seen = new Set<string>();
  const roster: Option[] = text ? [] : encounter.combatants.flatMap(row => {
    if (row.kind === "pc" || row.kind === "lair") return [];
    const template = combatantTemplate(row);
    const key = "roster:" + (row.entityId ?? row.ref ?? "") + ":" + template.name.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key, name: template.name, template: async () => template,
      meta: join(template.stats.ac !== undefined ? t("combat.ac") + " " + template.stats.ac : "",
        template.hp ? t("combat.hp") + " " + template.hp : "") }];
  });
  const book: Option[] = (search?.data?.items ?? []).map(item => ({
    key: "book:" + item.ref, name: item.name + (item.alias ? " (" + item.alias + ")" : ""),
    meta: join(challenge(item.facets?.cr), item.facets?.type, item.source), template: () => bookTemplate(item.ref),
  }));

  async function add(option: Option) {
    const quantity = Math.min(quantities[option.key] ?? 1, room);
    if (busy || quantity < 1) return;
    setBusy(option.key);
    setError("");
    try {
      const template = await option.template();
      const label = quantity > 1 ? template.name + " × " + quantity : template.name;
      const added = await apply(before => addCombatants(before, creatureCombatants(template, before.combatants, quantity,
        { newId: () => freshRecord().id, rollHp, groupInitiative, waiting })), (before, next) => joinMessage(t("combat.added").replace("{name}", label), before, next));
      if (added) setQuantities(({ [option.key]: _, ...rest }) => rest);
    } catch (reason) {
      setError(bookError(reason));
    } finally {
      setBusy(undefined);
    }
  }

  const list = (title: string, options: Option[]) => options.length > 0 && <section className="combat-quick-group" aria-label={title}>
    <h3>{title}</h3>
    <ul className="combat-quick-list">
      {options.map(option => {
        const quantity = Math.min(quantities[option.key] ?? 1, Math.max(1, room));
        const set = (value: number) => setQuantities(previous => ({ ...previous, [option.key]: Math.max(1, Math.min(20, room, value)) }));
        return <li key={option.key} className="combat-quick-item">
          <span className="combat-quick-name">
            <strong>{option.name}</strong>
            <small>{option.meta}</small>
          </span>
          <span className="combat-stepper" role="group" aria-label={t("combat.quantity") + " " + option.name}>
            <IconButton icon="minus" label={t("combat.fewer") + " " + option.name} disabled={quantity <= 1} onClick={() => set(quantity - 1)} />
            <output aria-label={t("combat.quantity") + " " + option.name}>{quantity}</output>
            <IconButton icon="plus" label={t("combat.more") + " " + option.name} disabled={quantity >= Math.min(20, room)}
              onClick={() => set(quantity + 1)} />
          </span>
          <Button icon="plus" disabled={room < 1 || !!busy} aria-busy={busy === option.key || undefined}
            aria-label={t("combat.addNamed").replace("{name}", option.name)} onClick={() => void add(option)}>
            {t("combat.quickAdd")}</Button>
        </li>;
      })}
    </ul>
  </section>;

  return <div className="combat-quick">
    <div className="combat-quick-search">
      <label className="combat-search">
        <span className="sr-only">{t("combat.search")}</span>
        <Icon name="search" />
        <input type="search" maxLength={256} value={query} placeholder={t("combat.searchPlaceholder")}
          aria-label={t("combat.search")} onChange={event => { setQuery(event.target.value); setError(""); }} />
      </label>
      <Chip selected={rollHp} icon="dice" onClick={() => setRollHp(!rollHp)}>{t("combat.rollHp")}</Chip>
      <Chip selected={groupInitiative} icon="users" onClick={() => setGroupInitiative(!groupInitiative)}>{t("combat.groupInitiative")}</Chip>
      <Chip selected={waiting} icon="hourglass" onClick={() => setWaiting(!waiting)}>{t("combat.asReinforcements")}</Chip>
    </div>
    {room < 1 && <p role="status">{t("combat.rosterFull")}</p>}
    {list(t("combat.inEncounter"), roster)}
    {list(t("combat.campaignMonsters"), campaign)}
    {text && list(t("combat.bookCreatures"), book)}
    {text && !search && <p role="status">{t("combat.referenceLoading")}</p>}
    {text && search?.data && !book.length && !campaign.length && <p role="status">{t("combat.noResults")}</p>}
    {search?.offline && <p className="combat-muted"><Icon name="info" /> {t("combat.offlineResults")}</p>}
    {(error || (text && search?.error)) && <p role="alert">{error || search?.error}</p>}
  </div>;
}
