import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ROUTES, mentionedEntityIds, type Entity, type EntityOf } from "@dmsp/shared";
import { xpDifficulty } from "@dmsp/generators";
import { t } from "../../core/i18n.js";
import { Badge, Button, Card, CardGrid, Chip, IconButton, entityIcon } from "../../core/ui/index.js";
import type { SessionPrep } from "../../sync/index.js";
import { useLiveRecords } from "../../sync/use-live.js";
import { enemyXp, rosterSummary, type Encounter } from "../combat/model.js";
import { freshRecord } from "../map/requests.js";
import { EntityPicker } from "../world/EntityPicker.js";
import { MutationError, typeGroup, typeLabel, typeOrder, useMutation } from "../world/controls.js";
import { combatUrl } from "../world/mentions.js";
import { entitiesPath, save, sortedByName, useRequest, worldUrl } from "../world/requests.js";

export const combatsPath = (campaignId: string) => ROUTES.combats.replace(":campaignId", encodeURIComponent(campaignId));

/** Entities mentioned anywhere in the prep notes that are not in the cast yet, in first-mention order. */
export function mentionedOutsideCast(prep: SessionPrep, cast: readonly string[]) {
  const listed = new Set(cast);
  return mentionedEntityIds(Object.values(prep).join("\n")).filter(id => !listed.has(id));
}

/** Manage: who and what is likely to appear this session (ordered entity ids). */
export function CastEditor({ campaignId, cast, prep, onChange }: {
  campaignId: string; cast: string[]; prep: SessionPrep; onChange: (cast: string[]) => void;
}) {
  const entities = useRequest<Entity[]>(entitiesPath(campaignId), 0, true);
  const byId = new Map((entities?.data ?? []).map(entity => [entity.id, entity]));
  const mentioned = mentionedOutsideCast(prep, cast).filter(id => byId.has(id));
  return <section className="world-panel world-stack session-cast-editor" aria-labelledby="session-cast-title">
    <h3 id="session-cast-title">{t("sessions.cast")}</h3>
    <p className="world-muted">{t("sessions.castHint")}</p>
    {cast.length ? <ul className="session-cast-chips">{cast.map(id => {
      const entity = byId.get(id);
      const name = entity?.name ?? t(entities?.data ? "world.unavailable" : "world.loading");
      return <li key={id}><Chip entity={entity?.type} removeLabel={name}
        onRemove={() => onChange(cast.filter(other => other !== id))}>{name}</Chip></li>;
    })}</ul> : <p>{t("sessions.castEmpty")}</p>}
    <div className="world-field">
      <span className="world-field-label">{t("sessions.castAdd")}</span>
      <EntityPicker campaignId={campaignId} value={null} label={t("sessions.castAdd")} onChange={() => {}}
        onSelect={entity => { if (!cast.includes(entity.id)) onChange([...cast, entity.id]); }} />
    </div>
    {mentioned.length > 0 && <div className="world-row">
      <span>{t("sessions.castMentioned").replace("{names}", mentioned.map(id => byId.get(id)!.name).join(", "))}</span>
      <Button icon="plus" onClick={() => onChange([...cast, ...mentioned])}>{t("sessions.castAddAll")}</Button>
    </div>}
  </section>;
}

/** Manage: link prepared combats to the session, or create one and go prepare it. */
export function CombatLinksEditor({ campaignId, combats, onChange, onPrepare }: {
  campaignId: string; combats: string[]; onChange: (combats: string[]) => void;
  /** Called after a new combat is created and linked: the editor saves, then opens it. */
  onPrepare: (url: string) => void;
}) {
  const [revision, setRevision] = useState(0);
  const result = useRequest<Encounter[]>(combatsPath(campaignId), revision, true, 0, true);
  const rows = (result?.data ?? []).filter(row => row.deletedAt === null);
  const byId = new Map(rows.map(row => [row.id, row]));
  const available = sortedByName(rows.filter(row => !row.finished && !combats.includes(row.id)));
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const creation = useMutation();
  function create() {
    if (!name.trim() || creation.busy) return;
    void creation.run(async () => {
      const created = await save<Encounter>(combatsPath(campaignId), { id: freshRecord().id, name: name.trim(), combatants: [] });
      setName("");
      onChange([...combats, created.id]);
      onPrepare(combatUrl(campaignId, created.id));
    });
  }
  return <section className="world-panel world-stack" aria-labelledby="session-combats-title">
    <h3 id="session-combats-title">{t("sessions.combats")}</h3>
    <p className="world-muted">{t("sessions.combatsHint")}</p>
    {combats.length ? <ul className="session-combat-links">{combats.map(id => {
      const row = byId.get(id);
      const label = row?.name ?? t(result?.data ? "sessions.combatMissing" : "world.loading");
      return <li key={id}>
        <strong>{label}</strong>
        {row && <small>{rosterSummary(row.combatants) || t("sessions.noCombatants")}</small>}
        {row?.finished && <Badge>{t("sessions.combatFinished")}</Badge>}
        {row && <Link to={combatUrl(campaignId, id)}>{t("sessions.combatPrepare")}</Link>}
        <IconButton icon="close" label={t("sessions.combatUnlink").replace("{name}", label)}
          onClick={() => onChange(combats.filter(other => other !== id))} />
      </li>;
    })}</ul> : <p>{t("sessions.combatsEmpty")}</p>}
    <div className="world-row">
      <label className="world-field">{t("sessions.combatLink")}
        <select value={pick} onChange={event => setPick(event.target.value)} onFocus={() => setRevision(value => value + 1)}>
          <option value="">{t("sessions.combatPick")}</option>
          {available.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
      </label>
      <Button disabled={!pick} onClick={() => { onChange([...combats, pick]); setPick(""); }}>{t("sessions.combatLink")}</Button>
    </div>
    {/* Inside the session form: no nested <form>, Enter creates the combat. */}
    <div className="world-row">
      <label className="world-field">{t("sessions.combatName")}
        <input maxLength={120} value={name} onChange={event => setName(event.target.value)} onKeyDown={event => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          create();
        }} />
      </label>
      <Button icon="plus" disabled={!name.trim() || creation.busy} onClick={create}>{t("sessions.combatNew")}</Button>
    </div>
    <MutationError error={creation.error} />
  </section>;
}

/** Table: the cast as tappable cards grouped by entity type; tapping opens the entity sheet. */
export function TableCast({ cast, entities, campaignId, onOpen }: {
  cast: readonly string[]; entities: ReadonlyMap<string, Entity>; campaignId: string; onOpen: (id: string) => void;
}) {
  if (!cast.length) return null;
  const order = new Map(cast.map((id, index) => [id, index]));
  const known = cast.flatMap(id => entities.get(id) ?? []);
  const missing = cast.length - known.length;
  return <section className="session-cast" aria-labelledby="table-cast-title">
    <h2 id="table-cast-title">{t("sessions.cast")}</h2>
    {typeOrder.map(type => {
      const group = known.filter(entity => entity.type === type).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
      return group.length ? <section key={type} aria-label={typeGroup(type)}>
        <h3 className="session-cast-type">{typeGroup(type)}</h3>
        <CardGrid as="ul" view="grid" min="12rem" animate={false}>{group.map(entity => <Card key={entity.id} as="li" interactive
          entity={entity.type} icon={entityIcon(entity.type)} meta={entity.summary || typeLabel(entity.type)}
          title={<a className="ui-card-link" href={worldUrl(campaignId, entity.id, true)} onClick={event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            onOpen(entity.id);
          }}>{entity.name}</a>} />)}</CardGrid>
      </section> : null;
    })}
    {missing > 0 && <p className="world-muted">{t("sessions.castMissing")} ({missing})</p>}
  </section>;
}

/** Table: linked prepared combats with one-tap Start (or Resume when already running). */
export function TableCombats({ ids, entities, campaignId }: {
  ids: readonly string[]; entities: ReadonlyMap<string, Entity>; campaignId: string;
}) {
  const navigate = useNavigate();
  // Prepared combats come from the server, else from the prepared snapshot plus local live edits (offline).
  const online = useRequest<Encounter[]>(combatsPath(campaignId), 0, true);
  const { records: combats } = useLiveRecords<Encounter>(campaignId, "combats", online?.data);
  const pcs = [...entities.values()].filter((entity): entity is EntityOf<"pc"> => entity.type === "pc");
  return <section className="session-cast" aria-labelledby="table-combats-title">
    <h2 id="table-combats-title">{t("sessions.combats")}</h2>
    <CardGrid as="ul" view="grid" min="15rem" animate={false}>{ids.map(id => {
      const combat = combats[id];
      if (!combat) return <Card key={id} as="li" icon="combat" title={t("sessions.combatMissing")} />;
      const inFight = combat.combatants.filter(row => row.kind === "pc").map(row => row.id);
      const levels = (inFight.length ? pcs.filter(pc => inFight.includes(pc.id)) : pcs.filter(pc => pc.data.active)).map(pc => pc.data.level);
      const enemies = enemyXp(combat);
      const difficulty = levels.length && enemies.length ? xpDifficulty(enemies, levels) : undefined;
      const running = combat.round > 0 && !combat.finished;
      return <Card key={id} as="li" icon="combat" title={combat.name}
        meta={rosterSummary(combat.combatants) || t("sessions.noCombatants")}
        footer={<>
          {difficulty && <Badge tone={difficulty.difficulty === "deadly" ? "danger" : difficulty.difficulty === "hard" ? "warning" : "neutral"}>
            {t(`encounters.difficulty.${difficulty.difficulty}`)}</Badge>}
          {running && <Badge tone="info">{t("sessions.combatRound").replace("{round}", String(combat.round))}</Badge>}
          {combat.finished ? <span className="world-muted">{t("sessions.combatFinished")}</span>
            : <Button icon="combat" aria-label={t(running ? "sessions.combatResume" : "sessions.combatStart").replace("{name}", combat.name)}
              onClick={() => navigate(combatUrl(campaignId, id, true, !running))}>
              {t(running ? "sessions.resume" : "combat.start")}
            </Button>}
        </>} />;
    })}</CardGrid>
  </section>;
}
