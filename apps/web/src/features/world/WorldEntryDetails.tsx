import { priceParts } from "./entityForm.js";
import { ABILITIES, type Entity, type EntityOf, type NameCulture } from "@dmsp/shared";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { fieldLabel, optionLabel } from "./controls.js";
import { BookLink, refLabel } from "./BookLink.js";
import { useSavedRecord } from "../../sync/use-hub.js";
import { culturesPath, entitiesPath, useRequest, worldUrl } from "./requests.js";

const ShopSale = lazy(() => import("./ShopSale.js"));
const StatsPanel = lazy(() => import("../reference/BookSheet.js").then(module => ({ default: module.StatsPanel })));

export interface EntryContext {
  campaignId: string;
  table?: boolean;
  revision?: number;
}

export function EntryDetails({ entity, context, cultures, npcPart }: {
  entity: Entity; context: EntryContext; cultures?: NameCulture[]; npcPart?: "facts" | "relations";
}) {
  const related = (id: string | null) => id && <RelatedLink {...context} id={id} />;
  switch (entity.type) {
    case "shop":
      return <>
        <DetailPanel values={{
          businessType: entity.data.businessType,
          ownerId: related(entity.data.ownerId),
          wealth: entity.data.wealth && optionLabel(entity.data.wealth),
        }} />
        <ShopInventory key={entity.id + ":" + entity.version} entity={entity} context={context} />
        {!!entity.data.menu.length && <Stock context={context} title={fieldLabel("menu")} items={entity.data.menu} />}
      </>;
    case "npc": {
      const { race, profession, motivation, quirk, voice, statsRef, factionId, homeLocationId } = entity.data;
      const facts = { race, profession, voice, quirk, motivation };
      const relations = { factionId: related(factionId), homeLocationId: related(homeLocationId),
        statsRef: statsRef && <Reference {...context} reference={statsRef} /> };
      return <>
        <DetailPanel title={npcPart === "relations" ? t("world.connections") : undefined}
          values={npcPart === "facts" ? facts : npcPart === "relations" ? relations : { ...facts, ...relations }} />
        {npcPart !== "relations" && <SpellsPanel spells={entity.data.spells} table={context.table} />}
        {npcPart !== "relations" && statsRef && <StatsSection key={statsRef} campaignId={context.campaignId} statsRef={statsRef} />}
      </>;
    }
    case "location":
      return <DetailPanel values={{ status: entity.data.status }} />;
    case "faction": {
      const { motivation, attitudeToParty, nameCultureId, structure, relations } = entity.data;
      return <>
        <DetailPanel values={{
          motivation, attitudeToParty: optionLabel(attitudeToParty),
          nameCultureId: nameCultureId && <CultureName {...context} id={nameCultureId} cultures={cultures} />,
        }} />
        {!!structure.length && <section className="world-panel world-stack">
          <h3>{fieldLabel("structure")}</h3>
          <dl className="world-facts">{structure.map(({ rank, description }, index) =>
            <div key={index}><dt>{rank}</dt><dd>{description}</dd></div>)}</dl>
        </section>}
        {!!relations.length && <section className="world-panel world-stack">
          <h3>{fieldLabel("relations")}</h3>
          <ul className="world-relation-list">{relations.map(({ factionId, stance }, index) => <li key={index}>
            {related(factionId)} <span className="world-chip">{optionLabel(stance)}</span>
          </li>)}</ul>
        </section>}
      </>;
    }
    case "pc": {
      const { player, race, className, level, background, goals, skills, languages, passives } = entity.data;
      const { ac, maxHp, initiativeBonus, speed, spellSaveDc, combatNotes } = entity.data;
      const bonus = (value: number) => (value < 0 ? "−" + Math.abs(value) : "+" + value);
      const saves = ABILITIES.flatMap(key => entity.data.saves?.[key] === undefined ? []
        : [fieldLabel(key) + " " + bonus(entity.data.saves[key]!)]).join(", ");
      return <>
        <DetailPanel values={{ player, race, className, level, background, goals, skills: skills.join(", "), languages: languages.join(", ") }} />
        <DetailPanel title={t("combat.pcSheet")} values={{ ac, maxHp, speed, spellSaveDc,
          initiativeBonus: initiativeBonus === undefined ? undefined : bonus(initiativeBonus), saves, combatNotes }} />
        {Object.keys(passives).length > 0 && <section className="world-panel world-stack">
          <h3>{fieldLabel("passives")}</h3><Facts values={passives} />
        </section>}
      </>;
    }
    case "threat":
      return <>
        <DetailPanel values={{ goal: entity.data.goal, ifUnchecked: entity.data.ifUnchecked }} />
        {!!entity.data.steps.length && <section className="world-panel world-stack">
          <h3>{fieldLabel("steps")}</h3>
          <ol>{entity.data.steps.map(({ text, done }, index) => <li key={index}>{done ? <s>{text}</s> : text}</li>)}</ol>
        </section>}
      </>;
    case "item":
      return <DetailPanel values={{
        holderId: related(entity.data.holderId),
        ref: entity.data.ref && <Reference {...context} reference={entity.data.ref} />,
      }} />;
    case "monster":
      return <>
        <DetailPanel values={{
          baseRef: entity.data.baseRef && <Reference {...context} reference={entity.data.baseRef} />,
        }} />
        <SpellsPanel spells={entity.data.spells} table={context.table} />
      </>;
    case "document":
      return null;
  }
}

/** Book spells as tappable links that open the spell in a sheet. */
export function SpellsPanel({ spells, table }: { spells?: string[]; table?: boolean }) {
  if (!spells?.length) return null;
  return <section className="world-panel world-stack">
    <h3>{fieldLabel("spells")}</h3>
    <ul className="world-entry-tags world-spells" aria-label={fieldLabel("spells")}>{spells.map(ref => <li key={ref}>
      <BookLink reference={ref} label={refLabel(ref)} table={table} />
    </li>)}</ul>
  </section>;
}

/** The NPC's linked stat block (book creature or campaign monster), drawn in place; collapsible. */
function StatsSection({ campaignId, statsRef }: { campaignId: string; statsRef: string }) {
  const [open, setOpen] = useState(true);
  return <details className="world-panel world-stack world-stats" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><h3>{t("world.statBlock")}</h3></summary>
    {open && <Suspense fallback={<p role="status">{t("world.loading")}</p>}>
      <StatsPanel campaignId={campaignId} statsRef={statsRef} />
    </Suspense>}
  </details>;
}

function definedFacts(values: Record<string, ReactNode>) {
  return Object.entries(values).filter(([, value]) => value != null && value !== "" && value !== false);
}

function DetailPanel({ values, title = t("world.details") }: { values: Record<string, ReactNode>; title?: string }) {
  if (!definedFacts(values).length) return null;
  return <section className="world-panel world-stack"><h3>{title}</h3><Facts values={values} /></section>;
}

export function Facts({ values }: { values: Record<string, ReactNode> }) {
  return <dl className="world-facts">{definedFacts(values).map(([name, value]) => <div key={name}>
    <dt>{fieldLabel(name)}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

export function RelatedLink({ campaignId, id, table, revision }: EntryContext & { id: string }) {
  const online = useRequest<Entity>(entitiesPath(campaignId) + "/" + encodeURIComponent(id), revision);
  const saved = useSavedRecord(table && online?.error ? campaignId : null, "entities", id) as Entity | undefined;
  const result = saved ? { data: saved, error: undefined } : online;
  if (!result?.data) return <span className="world-muted">{t(result?.error ? "world.unavailable" : "world.loading")}</span>;
  return <Link to={worldUrl(campaignId, id, table)}>{result.data.name}</Link>;
}

export function CultureName({ campaignId, id, cultures }: EntryContext & { id: string; cultures?: NameCulture[] }) {
  const result = useRequest<NameCulture[]>(cultures ? null : culturesPath(campaignId), 0, true);
  const items = cultures ?? result?.data;
  return items?.find(culture => culture.id === id)?.name
    ?? t(items || result?.error ? "world.unavailable" : "world.loading");
}

function Reference({ campaignId, reference, table, children = t("nav.reference") }: EntryContext & {
  reference: string; children?: ReactNode;
}) {
  const href = reference.startsWith("entity:")
    ? worldUrl(campaignId, reference.slice("entity:".length), table)
    : (table ? "/table/reference?" : "/manage/reference?") + new URLSearchParams({ ref: reference });
  return <Link to={href}>{children}</Link>;
}

function ShopInventory({ entity, context }: { entity: EntityOf<"shop">; context: EntryContext }) {
  const [current, setCurrent] = useState(entity);
  const [index, setIndex] = useState<number>();
  const canUndo = current.data.lastSale?.version === current.version;
  return <>
    <Stock context={context} title={fieldLabel("inventory")} items={current.data.inventory}
      sell={row => setIndex(row)} />
    {(index !== undefined || canUndo) && <Suspense fallback={null}>
      <ShopSale key={current.version + ":" + index} shop={current} index={index} cancel={() => setIndex(undefined)}
        changed={updated => { setCurrent(updated); setIndex(undefined); }} />
    </Suspense>}
  </>;
}

function Stock({ title, items, context, sell }: {
  title: string; items: EntityOf<"shop">["data"]["inventory"]; context: EntryContext; sell?: (index: number) => void;
}) {
  return <section className="world-panel world-stock world-stack">
    <h3>{title}</h3>
    {items.length ? <table aria-label={title}>
      <colgroup><col /><col className="world-stock-number" /><col className="world-stock-number" />{sell && <col />}</colgroup>
      <thead><tr>
        <th scope="col">{fieldLabel("name")}</th>
        <th scope="col">{t("world.stockPrice")}</th>
        <th scope="col">{t("world.stockQuantity")}</th>
        {sell && <th scope="col"><span className="world-visually-hidden">{t("shop.sell")}</span></th>}
      </tr></thead>
      <tbody>{items.map((item, index) => <tr key={index}>
        <td>
          <strong>{item.ref ? <Reference {...context} reference={item.ref}>{item.name}</Reference> : item.name}</strong>
          {item.notes && <div className="world-stock-notes">{item.notes}</div>}
          {item.hiddenDc != null && <small className="world-chip">{t("world.stockHidden")} {item.hiddenDc}</small>}
        </td>
        <td>{formatStockPrice(item.priceCp)}</td>
        <td>{item.quantity ?? t("world.stockUnlimited")}</td>
        {sell && <td><Button disabled={item.quantity === 0} onClick={() => sell(index)}
          aria-label={t("shop.sell") + " " + item.name}>{t("shop.sell")}</Button></td>}
      </tr>)}</tbody>
    </table> : <p className="world-muted">{t("world.stockEmpty")}</p>}
  </section>;
}


function formatStockPrice(copper: number | null) {
  const { amount, unit } = priceParts(copper);
  return amount == null ? "?" : `${amount} ${t(`world.priceUnit.${unit}`)}`;
}
