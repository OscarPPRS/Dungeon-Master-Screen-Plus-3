import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ROUTES, type Entity, type EntityOf } from "@dmsp/shared";
import { xpDifficulty } from "@dmsp/generators";
import { Badge, Button, DragHandle, EmptyState, Icon, IconButton, PageHeader, useConfirm, useSortable, useToast } from "../../core/ui/index.js";
import { useSavedCampaign } from "../../table-mode/campaign-data.js";
import { useLiveRecords, useSettledPending } from "../../sync/use-live.js";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { useDice } from "../reference/dice/index.js";
import { campaignKey, entitiesPath, entityImageUrl, errorText, remove, useRequest } from "../world/requests.js";
import { CombatantCard, CombatHp, CombatInitiative, CombatPortrait, CombatProfile, HpStateBadge } from "./CombatantCard.js";
import { QuickAdd, type Apply } from "./QuickAdd.js";
import { fingerprint, lastEncounter, readContext, rememberEncounter, turnKey, undoLimit, writeContext, type UndoStep } from "./context.js";
import { ROSTER_LIMIT, addCombatant, addCombatants, applyHp, combatSeconds, concentrationEnded, duplicateEncounter, enemyXp, enterCombat, holdBack, hpState, initiativeOrder, isDefeated, nextTurn,
  numberedNames, pcCombatant, pendingSaves, removeCombatant, resolveSave, reorderCombatants, rollMissingPcInitiative, rollMonsterInitiative, setInitiative, sideOf,
  startPrepared, tracksHp, type Combatant, type Encounter } from "./model.js";
import { CombatActions, CombatSheet, PartyInitiative, conditionIcon, conditionLabel, joinMessage } from "./CombatActions.js";
import { CombatSummary, formatLogTime } from "./CombatSummary.js";
import { DeletedEncounter } from "./DeletedEncounter.js";
import "./combat.css";

export default function CombatPage() {
  const [query, setQuery] = useSearchParams();
  const campaignId = query.get("campaign") ?? localStorage.getItem(campaignKey);
  return <section className="combat">
    <PageHeader title={t("nav.combat")} />
    {campaignId ? <CampaignCombat key={campaignId} campaignId={campaignId} setQuery={setQuery} />
      : <EmptyState title={t("combat.pickCampaign")} />}
  </section>;
}

function CampaignCombat({ campaignId, setQuery }: { campaignId: string; setQuery: ReturnType<typeof useSearchParams>[1] }) {
  const [query] = useSearchParams();
  const path = ROUTES.combats.replace(":campaignId", campaignId);
  const result = useRequest<Encounter[]>(path, 0, true);
  const live = useLiveRecords<Encounter>(campaignId, "combats", result?.data);
  const pending = useSettledPending(live.pending, live.status);
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const notified = useRef(false);
  useEffect(() => {
    // One toast per connection loss: the background flush retries every few seconds.
    if (live.status === "offline" && !notified.current) toast.info(t("sync.localSaved"));
    if (live.status === "offline") notified.current = true;
    if (live.status === "idle" && !live.pending) notified.current = false;
  }, [live.status, live.pending, toast]);
  const encounters = Object.values(live.records).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const encounterId = query.get("encounter");
  // Without one in the URL (the Combat tab), reopen the encounter this browser tab was on unless it is over.
  const remembered = live.records[lastEncounter(campaignId) ?? ""];
  const current = encounterId ? live.records[encounterId] : remembered && !remembered.finished ? remembered : encounters[0];
  useEffect(() => { if (encounterId) rememberEncounter(campaignId, encounterId); }, [campaignId, encounterId]);
  // `?start=1` (Start from the session at the table): wait until the local copy is at least the server's version.
  const onlineRow = result?.data?.find(row => row.id === current?.id);
  const startReady = query.get("start") === "1" && current && (result?.error || (result?.data && (!onlineRow || current.version >= onlineRow.version)));
  function clearStart() {
    setQuery(previous => {
      const next = new URLSearchParams(previous);
      next.delete("start");
      return next;
    }, { replace: true });
  }

  function select(id: string) {
    if (!id) rememberEncounter(campaignId, "");
    setQuery(previous => {
      const next = new URLSearchParams(previous);
      next.set("campaign", campaignId);
      if (id) next.set("encounter", id);
      else next.delete("encounter");
      return next;
    }, { replace: true });
  }

  async function deleteEncounter(row: Encounter) {
    if (!await confirm({ title: t("combat.deletePrompt").replace("{name}", row.name), tone: "danger", confirmLabel: t("combat.delete") })) return;
    try {
      await live.erase(row.id, latest => remove<Encounter>(path + "/" + row.id, latest.version));
      select("");
    } catch (error) {
      toast.error(errorText(error));
    }
  }

  const setup = <EncounterSetup encounters={encounters} current={current} select={select} create={name => {
      const row = { ...freshRecord(), campaignId, name, combatants: [], round: 0, activeId: null, acted: [], finished: false };
      void live.update(row, true).catch(() => {});
      select(row.id);
    }}
    duplicate={current ? () => {
      const copyName = t("combat.copyName").replace("{name}", current.name).slice(0, 120);
      const cloned = duplicateEncounter(current, copyName, freshRecord, () => freshRecord().id);
      void live.update(cloned, true).catch(() => {});
      select(cloned.id);
      toast.success(t("combat.duplicated"));
    } : undefined} />;
  const status = <>
    {pending > 0 && <Badge tone="warning" icon="warning">
      {t(pending === 1 ? "sync.pendingOne" : "sync.pending").replace("{count}", String(pending))}</Badge>}
    {live.status === "error" && <Badge tone="danger" icon="error">{t("sync.localError")}</Badge>}
  </>;

  return <>
    {confirmDialog}
    {current && live.issues[current.id] && <DeletedEncounter encounter={current} remove={() => void deleteEncounter(current)}
      saveCopy={copy => {
        void live.update(copy, true).then(() => live.erase(current.id, async row => row)).catch(() => {});
        select(copy.id);
      }} />}
    {!current && <details className="combat-setup" open>
      <summary>{t("combat.encounter")}</summary>
      <div className="combat-setup-form">{setup}</div>
    </details>}
    {!current && result?.error && live.status !== "error" && <p role="status">{t("combat.failed")}</p>}
    {!current && !result && <p role="status">{t("combat.loading")}</p>}
    {current && <EncounterPanel key={current.id} encounter={current} setup={setup} status={status} onDelete={() => void deleteEncounter(current)}
      latest={() => live.current.current[current.id] ?? current} persist={live.update}
      autoStart={startReady ? clearStart : undefined} />}
  </>;
}

function EncounterSetup({ encounters, current, select, create, duplicate }: {
  encounters: Encounter[]; current?: Encounter; select: (id: string) => void; create: (name: string) => void;
  duplicate?: () => void;
}) {
  const [name, setName] = useState("");
  return <>
    <label>{t("combat.encounter")}
      <select value={current?.id ?? ""} onChange={event => select(event.target.value)}>
        <option value="">{t("combat.pickEncounter")}</option>
        {encounters.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>
    <form className="combat-row" onSubmit={event => {
      event.preventDefault();
      if (!name.trim()) return;
      create(name.trim());
      setName("");
    }}>
      <label>{t("combat.name")}
        <input required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
      </label>
      <Button type="submit">{t("combat.create")}</Button>
    </form>
    {duplicate && <Button icon="copy" onClick={duplicate}>{t("combat.duplicate")}</Button>}
  </>;
}

function formatCombatElapsed(round: number) {
  const seconds = combatSeconds(round);
  if (seconds < 60) return t("combat.elapsedTime").replace("{seconds}", String(seconds));
  return t("combat.elapsedMinutes")
    .replace("{minutes}", String(Math.floor(seconds / 60)))
    .replace("{seconds}", String(seconds % 60));
}

function EncounterPanel({ encounter, latest, persist, setup, status, onDelete, autoStart }: {
  encounter: Encounter;
  latest: () => Encounter;
  persist: (next: Encounter) => Promise<void>;
  setup: ReactNode;
  status: ReactNode;
  onDelete: () => void;
  /** Set when opened with `?start=1`: start (or prepare to start) once, then clear the request. */
  autoStart?: () => void;
}) {
  const toast = useToast();
  const dice = useDice();
  const [confirmDialog, confirm] = useConfirm();
  const [amount, setAmount] = useState("1");
  const [initial] = useState(() => readContext(encounter));
  const [targetIds, setTargets] = useState<string[]>(initial.targets);
  const targets = targetIds.filter(id => encounter.combatants.some(row => row.id === id && row.kind !== "lair" && !row.waiting && !isDefeated(row)));
  // An empty encounter opens ready to add; one with a roster shows the roster first.
  const [startsEmpty] = useState(!encounter.combatants.length);
  const [half, setHalf] = useState(false);
  const [sheet, setSheet] = useState<"party" | "menu">();
  const [concRolls, setConcRolls] = useState<Record<string, { total: number; dc: number; detail: string }>>({});
  const saved = useSavedCampaign(encounter.campaignId);
  const partyRequest = useRequest<Entity[]>(entitiesPath(encounter.campaignId), 0, true);
  const campaignEntities = (partyRequest?.data ?? Object.values(saved?.records ?? {}).filter(item => item.table === "entities")
    .map(item => item.record as unknown as Entity)).filter(row => row.deletedAt === null);
  const campaignPcs = campaignEntities.filter((row): row is EntityOf<"pc"> => row.type === "pc");
  const monsters = campaignEntities.filter((row): row is EntityOf<"monster"> => row.type === "monster")
    .sort((a, b) => a.name.localeCompare(b.name));
  const party = campaignPcs.filter(row => row.data.active);
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean }>();
  const roster = useRef<HTMLOListElement>(null);
  const strip = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState(initial.selection);
  const undo = useRef<UndoStep[]>(initial.undo);
  const [undoCount, setUndoCount] = useState(initial.undo.length);
  const returnedTo = useRef(initial.scroll === undefined ? undefined : encounter.activeId);
  const context = useRef({ selection, targets: targetIds, turn: "" });
  context.current = { selection, targets: targetIds, turn: turnKey(encounter) };
  const lastToast = useRef<number>();
  const ordered = initiativeOrder(encounter.combatants);
  const activeStrip = ordered.filter(row => !isDefeated(row));
  const concentrationChecks = encounter.finished ? [] : encounter.combatants.filter(row => pendingSaves(row).length > 0);
  const active = ordered.find(row => row.id === encounter.activeId);
  const running = encounter.round > 0 && !encounter.finished;
  const waiting = encounter.combatants.filter(row => row.waiting);
  const selected = encounter.combatants.find(row => row.id === selection) ?? active ?? ordered[0] ?? waiting[0];
  // Party levels for the 2014 difficulty budget: PCs in this fight, else the active party.
  const levels = (pcIds => (pcIds.length ? campaignPcs.filter(pc => pcIds.includes(pc.id)) : party).map(pc => pc.data.level))(
    encounter.combatants.filter(row => row.kind === "pc").map(row => row.id));
  const enemies = enemyXp(encounter);
  const difficulty = levels.length && enemies.length ? xpDifficulty(enemies, levels) : undefined;
  const difficultyBadge = difficulty && <Badge tone={difficulty.difficulty === "deadly" ? "danger" : difficulty.difficulty === "hard" ? "warning" : "neutral"}>
    {t("combat.difficulty").replace("{difficulty}", t(`encounters.difficulty.${difficulty.difficulty}`))
      .replace("{xp}", String(difficulty.adjustedXp))}</Badge>;
  const pcs = ordered.filter(row => row.kind === "pc");
  const full = encounter.combatants.length >= ROSTER_LIMIT;
  // The keypad names who it acts on; the card below only repeats that when the keypad is for several at once.
  const acting = !!selected && !encounter.finished && selected.kind !== "lair";
  const actionRows = targets.length ? ordered.filter(row => targets.includes(row.id)) : selected ? [selected] : [];

  // Coming back (another tab of the app, Back or a reload) restores the place; leaving saves it.
  useLayoutEffect(() => {
    const main = document.querySelector("main");
    const list = roster.current;
    if (main && initial.scroll !== undefined) main.scrollTop = initial.scroll;
    if (initial.selection) list?.querySelector<HTMLElement>('.combat-fighter[aria-pressed="true"]')?.focus({ preventScroll: true });
    // The page is already another route when this unmounts, so keep the last scroll seen here.
    let scroll = main?.scrollTop ?? 0;
    const record = () => { scroll = main?.scrollTop ?? 0; };
    const saveContext = () => writeContext(encounter.campaignId, encounter.id, { ...context.current, scroll, undo: undo.current });
    const hide = () => { if (document.visibilityState === "hidden") saveContext(); };
    main?.addEventListener("scroll", record, { passive: true });
    window.addEventListener("pagehide", saveContext);
    document.addEventListener("visibilitychange", hide);
    return () => {
      main?.removeEventListener("scroll", record);
      window.removeEventListener("pagehide", saveContext);
      document.removeEventListener("visibilitychange", hide);
      saveContext();
    };
  }, []);

  useEffect(() => {
    if (returnedTo.current !== encounter.activeId) {
      returnedTo.current = undefined;
      roster.current?.querySelector('[aria-current="step"]')?.scrollIntoView?.({ block: "nearest" });
    }
    strip.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ inline: "center", block: "nearest" });
  }, [encounter.activeId]);

  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current) return;
    autoStarted.current = true;
    const { needsParty } = startPrepared(latest());
    void apply(before => startPrepared(before).encounter, needsParty ? t("combat.partyFirst") : t("combat.round") + " 1");
    if (needsParty) setSheet("party");
    autoStart();
  }, [autoStart]);

  function restore() {
    const step = undo.current.at(-1);
    if (!step) return;
    const before = latest();
    // Another device or a sync conflict changed the encounter: an old snapshot must not overwrite it.
    const stale = fingerprint(before) !== step.after;
    undo.current = stale ? [] : undo.current.slice(0, -1);
    setUndoCount(undo.current.length);
    if (lastToast.current) toast.dismiss(lastToast.current);
    if (stale) {
      lastToast.current = toast.info(t("combat.undoStale"));
      return;
    }
    lastToast.current = toast.info(t("combat.restored"));
    void persist({ ...step.before, log: [...(before.log ?? []), { id: freshRecord().id, at: new Date().toISOString(), text: t("combat.restored") }] })
      .catch(() => {});
  }

  /** Applies the change to the newest local state at once, so fast taps never read a stale encounter. */
  const apply: Apply = async (change, describe = t("combat.changed")) => {
    const before = latest();
    const next = change(before);
    if (next === before) return false;
    const ended = concentrationEnded(before, next);
    const message = (typeof describe === "string" ? describe : describe(before, next)) +
      (ended.length ? ". " + t("combat.concentrationEnded").replace("{names}", ended.join(", ")) : "");
    const { log: _, ...snapshot } = before;
    undo.current = [...undo.current.slice(1 - undoLimit), { before: snapshot, after: fingerprint(next) }];
    rememberEncounter(encounter.campaignId, encounter.id);
    setUndoCount(undo.current.length);
    if (lastToast.current) toast.dismiss(lastToast.current);
    lastToast.current = toast.show(message, { duration: 6000, action: { label: t("combat.undo"), onClick: restore } });
    try {
      await persist({ ...next, log: [...(before.log ?? []), { id: freshRecord().id, at: new Date().toISOString(), text: message.slice(0, 2000) }] });
      return true;
    } catch { return false; }
  };

  function advance() {
    const before = latest();
    const advanced = nextTurn(before);
    const recharges = advanced.combatants.find(row => row.id === advanced.activeId)?.resources?.flatMap(entry => {
      const prior = before.combatants.find(row => row.id === advanced.activeId)?.resources?.find(item => item.id === entry.id);
      if (!prior || prior.used < prior.max || entry.kind !== "recharge" || entry.lastRoll === undefined) return [];
      return [t(entry.used ? "combat.notRecharged" : "combat.recharged").replace("{name}", entry.name).replace("{roll}", String(entry.lastRoll))];
    }) ?? [];
    const expired = before.combatants.flatMap(row => {
      const remaining = advanced.combatants.find(item => item.id === row.id)?.conditions ?? [];
      const names = row.conditions.filter(effect => !remaining.some(item => item.id === effect.id)).map(conditionLabel);
      return names.length ? [row.name + ": " + names.join(", ")] : [];
    });
    const turn = advanced.combatants.find(row => row.id === advanced.activeId)?.name;
    const round = t("combat.round") + " " + advanced.round + (turn ? ": " + turn : "");
    const message = [expired.length ? round + ". " + t("combat.expired") + " " + expired.join("; ") : round, ...recharges].join(". ");
    // The same rolls that built the message are saved (unless a newer change arrived meanwhile).
    void apply(current => current === before ? advanced : nextTurn(current), message);
    setSelection(undefined);
  }

  function reorder(from: number, to: number) {
    const row = ordered[from];
    const target = ordered[to];
    if (!row || !target || isDefeated(row) !== isDefeated(target) || row.kind === "lair" || target.kind === "lair") return;
    const reorderRows = () => apply(before => reorderCombatants(before, row.id, target.id));
    if (row.initiative === target.initiative) void reorderRows();
    else void confirm({ title: t("combat.changeScore").replace("{score}", String(target.initiative)) })
      .then(ok => { if (ok) void reorderRows(); });
  }

  const sortable = useSortable({ items: ordered, getKey: row => row.id, getLabel: row => row.name,
    onReorder: reorder, disabled: encounter.finished });

  function toggleTarget(id: string) {
    setTargets(rows => rows.includes(id) ? rows.filter(entry => entry !== id) : [...rows, id]);
  }

  function changeHp(ids: string[], delta: number) {
    const targets = latest().combatants.filter(row => ids.includes(row.id) && tracksHp(row));
    if (!targets.length) return Promise.resolve(false);
    const names = targets.map(row => row.name).join(", ");
    return apply(before => applyHp(before, targets.map(row => row.id), delta),
      names + ": " + (delta < 0 ? "−" : "+") + Math.abs(delta) + " " + t("combat.hp"));
  }

  function editRow(id: string, change: (row: Combatant, state: Encounter) => Combatant, message?: string) {
    return apply(before => ({
      ...before, combatants: before.combatants.map(row => row.id === id ? change(row, before) : row),
    }), message);
  }

  function enter(ids: string[]) {
    const names = latest().combatants.filter(row => ids.includes(row.id) && row.waiting).map(row => row.name).join(", ");
    return apply(before => enterCombat(before, ids),
      (before, next) => joinMessage(t("combat.entered").replace("{name}", names), before, next));
  }

  /** The waiting row plus its waiting group mates enter together. */
  const entering = (row: Combatant) => waiting.filter(item => item.id === row.id || (row.group && item.group === row.group)).map(item => item.id);

  const photos = new Map([...campaignPcs, ...monsters].flatMap(entry =>
    entry.imageAssetId ? [[entry.id, entityImageUrl(entry.campaignId, entry.imageAssetId)] as const] : []));
  const profile = selected && <CombatProfile row={selected} image={photos.get(selected.entityId ?? selected.id)} />;
  const partyWithAc = party.filter(pc => pc.data.ac !== undefined);

  function addParty() {
    void apply(before => addCombatants(before, partyWithAc.filter(pc => !before.combatants.some(row => row.id === pc.id))
      .map(pcCombatant)));
    setSheet("party");
  }

  const rosterTools = !encounter.finished && <div className="combat-row">
    <Button icon="users" disabled={!partyWithAc.length || full || partyWithAc.every(pc => ordered.some(row => row.id === pc.id))}
      onClick={addParty}>{t("combat.addParty")}</Button>
    <Button disabled={!pcs.length} onClick={() => setSheet("party")}>{t("combat.partyInitiative")}</Button>
    {!running && <Button icon="dice" disabled={!ordered.some(row => row.kind !== "pc" && row.kind !== "lair")}
      onClick={() => void apply(before => rollMonsterInitiative(before))}>
      {t("combat.rollInitiative")}
    </Button>}
    <Button disabled={full || ordered.some(row => row.kind === "lair")}
      onClick={() => void apply(before => addCombatant(before, {
        id: freshRecord().id, name: t("combat.lair"), kind: "lair", initiative: 20, hp: 0, maxHp: 0, conditions: [],
      }))}>{t("combat.addLair")}</Button>
  </div>;

  const missingAc = !encounter.finished && partyWithAc.length < party.length && <p className="combat-muted">
    {t("combat.partyMissingAc").replace("{names}", party.filter(pc => pc.data.ac === undefined).map(pc => pc.name).join(", "))}</p>;

  return <div className="combat-panel" aria-label={encounter.name} role="group">
    {confirmDialog}
    {running ? <header className="combat-toolbar">
      <h1 className="sr-only">{encounter.name}</h1>
      <div className="combat-turns" role="status">
        <div className="combat-round">
          <span>{t("combat.round")}</span>
          <strong>{encounter.round}</strong>
          <small className="combat-elapsed">{formatCombatElapsed(encounter.round)}</small>
        </div>
        <div className="combat-turn">
          {active && <CombatPortrait row={active} image={photos.get(active.entityId ?? active.id)} />}
          <strong><span className="sr-only">{t("combat.active")} </span>{active?.name ?? "—"}</strong>
        </div>
      </div>
      <div className="combat-sync">{status}</div>
      <IconButton icon="more" label={t("combat.menu")} onClick={() => setSheet("menu")} />
      <Button variant="primary" className="combat-next" disabled={!ordered.some(row => !isDefeated(row))}
        onClick={advance}>{t("combat.next")}</Button>
      {activeStrip.length > 0 && <nav ref={strip} className="combat-strip" aria-label={t("combat.initiativeStrip")}>
        {activeStrip.map(row => <button key={row.id} type="button" className="combat-strip-item"
          data-active={row.id === encounter.activeId || undefined}
          data-selected={row.id === selected?.id || undefined}
          data-kind={row.kind ?? "monster"}
          data-hp-state={hpState(row)}
          onClick={() => {
            setSelection(row.id);
            roster.current?.querySelector(`[data-combatant-id="${row.id}"]`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
          }}>
          <span className="combat-strip-init">{row.initiative}</span>
          <span className="combat-strip-name">{row.name}</span>
          {row.kind !== "lair" && <span className="combat-strip-hp" data-hp-state={hpState(row)} aria-hidden="true" />}
        </button>)}
      </nav>}
    </header> : <header className="ui-page-header">
      <h1>{encounter.name}</h1>
      {encounter.finished ? <Badge>{t("combat.finished")}</Badge> : difficultyBadge}
      <details className="combat-setup is-menu">
        <summary className="ui-button ui-ghost">{t("combat.encounter")}<Icon name="chevron-down" /></summary>
        <div className="combat-setup-form">
          {setup}
          <Button variant="danger" icon="delete" onClick={onDelete}>{t("combat.delete")}</Button>
        </div>
      </details>
      <div className="combat-sync">{status}</div>
      <div className="ui-page-header-actions">
        <IconButton icon="undo" label={t("combat.undo")} disabled={!undoCount} onClick={restore} />
        {!encounter.finished && <Button variant="primary" className="combat-next" disabled={!ordered.some(row => !isDefeated(row))}
          onClick={advance}>{t("combat.start")}</Button>}
      </div>
    </header>}
    {concentrationChecks.length > 0 && <section className="combat-conc-alerts" aria-label={t("combat.concentrationAlerts")}>
      {concentrationChecks.map(row => {
        const [dc = 0, ...later] = pendingSaves(row);
        const spell = row.concentration!.spell;
        const showSpell = spell && spell !== t("combat.concentrating");
        const rolled = concRolls[row.id]?.dc === dc ? concRolls[row.id] : undefined;
        return <div key={row.id} className="combat-conc-alert" role="alert">
          <div className="combat-conc-info">
            <Icon name="flame" />
            <strong>{row.name}</strong>
            {showSpell && <span className="combat-conc-spell">({spell})</span>}
            <Badge tone="warning">{t("combat.concentrationCheck").replace("{dc}", String(dc))}</Badge>
            {later.length > 0 && <span>{t("combat.concentrationThen").replace("{dcs}", later.join(", "))}</span>}
            {rolled && <Badge tone={rolled.total >= dc ? "ok" : "danger"}>
              {t(rolled.total >= dc ? "combat.concentrationPass" : "combat.concentrationFail").replace("{total}", String(rolled.total))}
            </Badge>}
          </div>
          <div className="combat-row">
            <Button icon="dice" onClick={() => {
              const con = row.sheet?.saves?.con;
              const expr = con === undefined ? "1d20" : con >= 0 ? `1d20+${con}` : `1d20${con}`;
              const rolledResult = dice.roll(expr, `${row.name}: ${t("combat.concentrationCheck").replace("{dc}", String(dc))}`);
              if (rolledResult) setConcRolls(prev => ({ ...prev, [row.id]: { total: rolledResult.total, dc, detail: rolledResult.detail } }));
            }}>{t("combat.concentrationRoll")}</Button>
            <Button onClick={() => {
              setConcRolls(prev => { const nextMap = { ...prev }; delete nextMap[row.id]; return nextMap; });
              void editRow(row.id, current => resolveSave(current, true), `${row.name}: ${t("combat.kept")}`);
            }}>{t("combat.concentrationKeep")}</Button>
            <Button variant="danger" onClick={() => {
              setConcRolls(prev => { const nextMap = { ...prev }; delete nextMap[row.id]; return nextMap; });
              void editRow(row.id, current => resolveSave(current, false),
                `${row.name}: ${t("combat.lost")}`);
            }}>{t("combat.concentrationBreak")}</Button>
          </div>
        </div>;
      })}
    </section>}
    {!running && !encounter.finished && <>
      <div className="combat-tools">
        <details className="combat-add" open={startsEmpty}>
          <summary>{t("combat.add")}</summary>
          <AddCombatants encounter={encounter} campaignPcs={campaignPcs} monsters={monsters} apply={apply} />
        </details>
        {rosterTools}
      </div>
      {missingAc}
    </>}
    {sheet === "menu" && <CombatSheet title={t("combat.menu")} close={() => setSheet(undefined)}>
      <div className="combat-menu">
        <div className="combat-row">
          <Button icon="undo" disabled={!undoCount} onClick={restore}>{t("combat.undo")}</Button>
          <Button variant="danger" onClick={() => {
            setSheet(undefined);
            void apply(before => ({ ...before, finished: true, activeId: null, acted: [] }), t("combat.finished"));
          }}>{t("combat.finish")}</Button>
        </div>
        {rosterTools}
        {missingAc}
        <details>
          <summary>{t("combat.add")}</summary>
          <AddCombatants encounter={encounter} campaignPcs={campaignPcs} monsters={monsters} apply={apply} />
        </details>
        <details>
          <summary>{t("combat.encounter")}</summary>
          <div className="combat-row">{setup}</div>
        </details>
      </div>
    </CombatSheet>}
    {sheet === "party" && pcs.length > 0 && <PartyInitiative rows={pcs} close={() => setSheet(undefined)}
      save={(id, initiative) => void apply(before => setInitiative(before, id, initiative))}
      rollMissing={() => void apply(before => rollMissingPcInitiative(before), t("combat.rolledMissing"))} />}
    {!encounter.combatants.length && !encounter.finished && <EmptyState title={t("combat.noCombatants")} />}
    {!!encounter.combatants.length && <div className="combat-desk">
      <div className="combat-lists">
      <ol ref={roster} className="combat-roster" aria-label={t("combat.roster")}>
        {ordered.map((row, index) => {
          const sortableItem = sortable.itemProps(row, index);
          const targeted = targets.includes(row.id);
          return <li key={row.id} {...sortableItem} className={sortableItem.className + (isDefeated(row) ? " combat-defeated" : "")}
            data-combatant-id={row.id}
            data-kind={row.kind ?? "monster"} data-targeted={targeted || undefined} data-hp-state={hpState(row)}
            data-side={row.kind === "lair" ? undefined : sideOf(row)}
            aria-current={row.id === encounter.activeId ? "step" : undefined}>
            {!encounter.finished && <DragHandle {...sortable.handleProps(row, index)} />}
            {encounter.finished || row.kind === "lair" ? <span className="combat-score" aria-label={t("combat.initiative") + " " + row.initiative}>
              {row.initiative}</span>
              : <CombatInitiative compact row={row}
                update={updated => apply(before => setInitiative(before, row.id, updated.initiative))} />}
            <button type="button" className="combat-fighter" aria-pressed={row.id === selected?.id}
              onPointerDown={event => {
                press.current = { x: event.clientX, y: event.clientY, fired: false, timer: window.setTimeout(() => {
                  if (press.current) press.current.fired = true;
                  if (!encounter.finished && row.kind !== "lair") toggleTarget(row.id);
                }, 450) };
              }}
              onPointerMove={event => {
                if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) {
                  window.clearTimeout(press.current.timer);
                }
              }}
              onPointerUp={() => window.clearTimeout(press.current?.timer)}
              onPointerCancel={() => window.clearTimeout(press.current?.timer)}
              onContextMenu={event => event.preventDefault()}
              onClick={event => {
                const held = event.detail > 0 && press.current?.fired;
                press.current = undefined;
                if (!held) setSelection(row.id);
              }}>
              <CombatPortrait row={row} image={photos.get(row.entityId ?? row.id)} />
              <span className="combat-fighter-name">
                <strong>{row.name}</strong>
                <span className="combat-fighter-status">
                  <HpStateBadge row={row} />
                  {row.kind === "pc" && row.hp === 0 && row.maxHp > 0 && !isDefeated(row) &&
                    <span className="combat-status">{t((row.deathSaves?.successes ?? 0) === 3 ? "combat.stable" : "combat.dying")}</span>}
                  {row.kind !== "pc" && row.kind !== "lair" && sideOf(row) !== "enemy" &&
                    <span className="combat-side-marker">{t(`combat.side.${sideOf(row)}`)}</span>}
                  {row.resources?.filter(entry => entry.kind === "recharge" && entry.used < entry.max).map(entry =>
                    <span className="combat-condition-marker combat-recharge-ready" key={entry.id}><Icon name="zap" />{entry.name}</span>)}
                  {row.note && <span className="combat-condition-marker combat-note-marker">{row.note}</span>}
                  {row.concentration && <span className="combat-condition-marker"><Icon name="flame" />{row.concentration.spell}</span>}
                  {row.conditions.map(effect => <span className="combat-condition-marker" key={effect.id}>
                    <Icon name={conditionIcon(effect)} />{conditionLabel(effect)}
                  </span>)}
                </span>
              </span>
              {row.kind !== "lair" && <CombatHp row={row} />}
            </button>
            {!encounter.finished && row.kind !== "lair" && !isDefeated(row) && <IconButton icon={targeted ? "check" : "plus"}
              label={t("combat.target") + " " + row.name} aria-pressed={targeted} onClick={() => toggleTarget(row.id)} />}
            {!encounter.finished && isDefeated(row) && <Button onClick={() =>
              void editRow(row.id, current => ({ ...current, defeated: false, hp: Math.max(current.hp, Math.min(1, current.maxHp)),
                ...(current.deathSaves && { deathSaves: { successes: 0, failures: 0 } }) }))}>{t("combat.restore")}</Button>}
          </li>;
        })}
      </ol>
      {sortable.status}
      {waiting.length > 0 && <section className="combat-waiting" aria-label={t("combat.reinforcements")}>
        <h2>{t("combat.reinforcements")}</h2>
        <ul>
          {waiting.filter((row, index) => !row.group || waiting.findIndex(item => item.group === row.group) === index).map(row => {
            const ids = entering(row);
            const name = ids.length > 1 ? waiting.filter(item => ids.includes(item.id)).map(item => item.name).join(", ") : row.name;
            return <li key={row.id} data-side={sideOf(row)}>
              <button type="button" className="combat-fighter" aria-pressed={row.id === selected?.id} onClick={() => setSelection(row.id)}>
                <CombatPortrait row={row} image={photos.get(row.entityId ?? row.id)} />
                <span className="combat-fighter-name"><strong>{name}</strong>
                  <span className="combat-fighter-status">
                    {ids.length > 1 && <span className="combat-condition-marker">{t("combat.group")} × {ids.length}</span>}
                    {row.kind !== "pc" && sideOf(row) !== "enemy" && <span className="combat-side-marker">{t(`combat.side.${sideOf(row)}`)}</span>}
                    {row.note && <span className="combat-condition-marker combat-note-marker">{row.note}</span>}
                  </span>
                </span>
                <CombatHp row={row} />
              </button>
              {!encounter.finished && <Button icon="forward"
                aria-label={t("combat.enterNamed").replace("{name}", name)} onClick={() => void enter(ids)}>{t("combat.enter")}</Button>}
            </li>;
          })}
        </ul>
      </section>}
      </div>
      {selected && <aside className="combat-inspector" aria-label={t("combat.selected")}>
        {acting && <CombatActions profile={profile}
          selected={selected} preparing={encounter.round === 0} amount={amount} setAmount={setAmount} half={half} setHalf={setHalf}
          targetNames={targets.length ? actionRows.map(row => row.name) : []}
          hasHpTargets={actionRows.some(tracksHp)}
          changeHp={delta => void changeHp(targets.length ? targets : [selected.id], delta)}
          clear={() => setTargets([])}
          update={(change, message, hpOnly) => {
            const rows = hpOnly ? actionRows.filter(tracksHp) : actionRows;
            const ids = new Set(rows.map(row => row.id));
            void apply(before => ({
              ...before, combatants: before.combatants.map(row => ids.has(row.id) ? change(row, before) : row),
            }), message && rows.map(row => row.name).join(", ") + ": " + message);
          }} />}
        <CombatantCard key={selected.id} row={selected} profile={acting && !targets.length ? undefined : profile}
          active={selected.id === active?.id} campaignId={encounter.campaignId}
          monster={selected.entityId ? monsters.find(entry => entry.id === selected.entityId) : undefined}
          editable={!encounter.finished} running={running} update={(change, message) => editRow(selected.id, change, message)}
          setScore={initiative => apply(before => setInitiative(before, selected.id, initiative))}
          enter={selected.waiting && !encounter.finished ? () => void enter(entering(selected)) : undefined}
          hold={!selected.waiting && !encounter.finished && selected.kind !== "lair" && selected.id !== encounter.activeId
            ? () => void apply(before => holdBack(before, selected.id), t("combat.heldBack").replace("{name}", selected.name)) : undefined}
          remove={() => void apply(before => removeCombatant(before, selected.id),
            t("combat.removed").replace("{name}", selected.name))} />
      </aside>}
    </div>}
    {encounter.finished && <CombatSummary encounter={encounter} activePcCount={party.length} difficulty={difficultyBadge || undefined} />}
    {!!encounter.log?.length && <details className="combat-log">
      <summary>{t("combat.log")}</summary>
      <ol>{[...encounter.log].reverse().map((entry, index) => <li key={entry.id ?? index}>
        <time dateTime={entry.at}>{formatLogTime(entry.at)}</time> {entry.text}</li>)}</ol>
    </details>}
  </div>;
}

function AddCombatants({ encounter, campaignPcs, monsters, apply }: {
  encounter: Encounter;
  campaignPcs: EntityOf<"pc">[];
  monsters: EntityOf<"monster">[];
  apply: Apply;
}) {
  return <div className="combat-add-form">
    <QuickAdd encounter={encounter} monsters={monsters} apply={apply} />
    <details className="combat-custom">
      <summary>{t("combat.custom")}</summary>
      <CustomCombatant encounter={encounter} campaignPcs={campaignPcs} apply={apply} />
    </details>
  </div>;
}

/** Secondary path: homebrew combatants typed by hand, or a single PC with a different AC or HP. */
function CustomCombatant({ encounter, campaignPcs, apply }: {
  encounter: Encounter;
  campaignPcs: EntityOf<"pc">[];
  apply: Apply;
}) {
  const [name, setName] = useState("");
  const [initiative, setScore] = useState("");
  const [hp, setHp] = useState("");
  const [isPc, setIsPc] = useState(false);
  const [pcId, setPcId] = useState("");
  const [ac, setAc] = useState("");
  const availablePcs = campaignPcs.filter(pc => !encounter.combatants.some(row => row.id === pc.id));
  const [quantity, setQuantity] = useState(1);
  const count = encounter.combatants.length;

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    const maxHp = Number(hp);
    const pc = availablePcs.find(row => row.id === pcId);
    const base: Combatant = pc ? pcCombatant(pc) : { id: freshRecord().id, name: name.trim(), initiative: 0, hp: 0, maxHp: 0, conditions: [] };
    const combatant: Combatant = { ...base, name: name.trim(), initiative: Number(initiative), rolled: Number(initiative) === 0 && initiative !== "" ? true : undefined, hp: maxHp, maxHp,
      ...(isPc ? { kind: "pc", ac: Number(ac) } : {}) };
    const message = t("combat.added").replace("{name}", quantity > 1 ? combatant.name + " × " + quantity : combatant.name);
    if (await apply(before => {
      if (before.combatants.some(row => row.id === combatant.id)) return before;
      const copies = pc ? 1 : quantity;
      const names = copies > 1 ? numberedNames(before.combatants, combatant.name, copies) : [combatant.name];
      return addCombatants(before, names.map((entry, index) => ({
        ...combatant, id: index === 0 ? combatant.id : freshRecord().id, name: entry,
      })));
    }, (before, next) => joinMessage(message, before, next))) {
      setName("");
      setQuantity(1);
      setHp("");
      setIsPc(false);
      setPcId("");
      setAc("");
      setScore("");
    }
  }

  return <form className="combat-row" onSubmit={add}>
    <label><input type="checkbox" checked={isPc} onChange={event => {
      setIsPc(event.target.checked);
      setPcId("");
      setQuantity(1);
    }} /> {t("combat.isPc")}</label>
    {isPc && availablePcs.length > 0 && <label>{t("combat.existingPc")}
      <select value={pcId} onChange={event => {
        const pc = availablePcs.find(row => row.id === event.target.value);
        setPcId(pc?.id ?? "");
        setName(pc?.name ?? "");
        setAc(pc?.data.ac === undefined ? "" : String(pc.data.ac));
        setHp(pc?.data.maxHp ? String(pc.data.maxHp) : "");
        setQuantity(1);
      }}>
        <option value="">{t("combat.manual")}</option>
        {availablePcs.map(pc => <option key={pc.id} value={pc.id}>{pc.name}</option>)}
      </select>
    </label>}
    <label>{t("combat.manual")}
      <input required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
    </label>
    <label>{t("combat.initiative")}
      <input type="number" min={-999} max={999} value={initiative} onChange={event => setScore(event.target.value)} />
    </label>
    <label>{t("combat.maxHp")}
      <input required={!isPc} type="number" min={isPc ? 1 : 0} max={999999} value={hp} onChange={event => setHp(event.target.value)} />
    </label>
    {isPc && <label>{t("combat.ac")}
      <input required type="number" min={0} max={999999} value={ac} onChange={event => setAc(event.target.value)} />
    </label>}
    {!pcId && <label>{t("combat.quantity")}
      <input type="number" min={1} max={Math.max(1, ROSTER_LIMIT - count)} required value={quantity}
        onChange={event => setQuantity(event.target.valueAsNumber || 1)} />
    </label>}
    <Button type="submit" variant="primary" icon="plus" disabled={count >= ROSTER_LIMIT}>{t("combat.add")}</Button>
  </form>;
}
