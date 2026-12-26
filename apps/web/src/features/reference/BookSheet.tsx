import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ROUTES, type BookRecord, type Entity, type EntityOf } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { Button, IconButton } from "../../core/ui/index.js";
import { activeRecord, useSavedCampaign } from "../../table-mode/campaign-data.js";
import { entitiesPath, useRequest, worldUrl } from "../world/requests.js";
import { BookView } from "./BookView.js";
import { useBookRequest } from "./useBookRequest.js";
import "../world/world.css";
import "./reference.css";

/**
 * Lazy chunk for book content opened from notes and sheets without leaving the page.
 * Offline it reads the prepared/recent book cache (see useBookRequest) or says the entry is not saved.
 */

const referencePath = (ref: string, table: boolean) =>
  (table ? "/table/reference?" : "/manage/reference?") + new URLSearchParams({ ref });

/** Side sheet with one book entry; links inside it open in the same sheet with a way back. */
export default function BookSheet({ reference, label, table = false, close }: {
  reference: string; label: string; table?: boolean; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [trail, setTrail] = useState([{ ref: reference, label }]);
  const current = trail.at(-1)!;
  const result = useBookRequest<BookRecord>(ROUTES.book + "/record?" + new URLSearchParams({ ref: current.ref }));
  useEffect(() => { dialog.current?.showModal(); }, []);
  const title = result?.data?.name ?? current.label;
  return <dialog ref={dialog} className="ui-dialog anim-dialog book-sheet" aria-label={title}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}>
    <header className="world-heading">
      <h2>{title}</h2>
      <IconButton icon="close" label={t("combat.close")} onClick={close} />
    </header>
    <div className="world-row">
      {trail.length > 1 && <Button icon="back" onClick={() => setTrail(previous => previous.slice(0, -1))}>{t("reference.backToRecord")}</Button>}
      <Link className="ui-button ui-secondary" to={referencePath(current.ref, table)} onClick={close}>{t("reference.openFull")}</Link>
    </div>
    {result?.offline && <p className="world-muted">{t("reference.offlineCopy")}</p>}
    {result?.error ? <p role="alert">{result.error}</p>
      : result?.data ? <BookView key={current.ref} record={result.data}
        onRef={(ref, name) => setTrail(previous => [...previous, { ref, label: name }])} />
      : <p role="status">{t("reference.loading")}</p>}
  </dialog>;
}

/**
 * Stat block linked from an NPC (`statsRef`): a book creature, or `entity:<id>` for a campaign monster
 * (its own stat block over the book creature it copies). Reads the Table snapshot when offline.
 */
export function StatsPanel({ campaignId, statsRef }: { campaignId: string; statsRef: string }) {
  if (statsRef.startsWith("entity:")) return <MonsterStats campaignId={campaignId} id={statsRef.slice("entity:".length)} />;
  return <BookStats reference={statsRef} />;
}

function BookStats({ reference }: { reference: string }) {
  const [trail, setTrail] = useState([reference]);
  const result = useBookRequest<BookRecord>(ROUTES.book + "/record?" + new URLSearchParams({ ref: trail.at(-1)! }));
  return <>
    {trail.length > 1 && <Button icon="back" onClick={() => setTrail(previous => previous.slice(0, -1))}>{t("reference.backToRecord")}</Button>}
    {result?.error ? <p role="alert">{result.error}</p>
      : result?.data ? <BookView key={trail.at(-1)} record={result.data} onRef={ref => setTrail(previous => [...previous, ref])} />
      : <p role="status">{t("reference.loading")}</p>}
  </>;
}

function MonsterStats({ campaignId, id }: { campaignId: string; id: string }) {
  const online = useRequest<Entity>(entitiesPath(campaignId) + "/" + encodeURIComponent(id));
  const saved = useSavedCampaign(online?.data ? null : campaignId);
  const entity = online?.data ?? activeRecord(saved, "entities", id) as Entity | undefined;
  if (!entity) return <p role="status">{t(online?.error ? "world.unavailable" : "world.loading")}</p>;
  if (entity.type !== "monster") return <Link to={worldUrl(campaignId, id)}>{entity.name}</Link>;
  const monster = entity as EntityOf<"monster">;
  if (!Object.keys(monster.data.statblock ?? {}).length) {
    return monster.data.baseRef ? <BookStats reference={monster.data.baseRef} /> : <p className="world-muted">{monster.name}</p>;
  }
  return <BookView record={{
    ref: "creature/" + monster.id + "|homebrew", kind: "creature", name: monster.name, source: t("combat.campaignMonster"),
    page: null, srd: false, facets: {}, raw: { name: monster.name, ...monster.data.statblock },
  }} onRef={() => {}} />;
}
