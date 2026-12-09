import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign, type Entity, type EntityType, type NameCulture } from "@dmsp/shared";
import { Button, Card, CardGrid, Chip, EmptyState, PageHeader, entityIcon } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel, typeOrder } from "./controls.js";
import { EntityEditor } from "./EntityEditor.js";
import { NameCultures } from "./NameCultures.js";
import { WorldDirectory } from "./WorldDirectory.js";
import { WorldEntry } from "./WorldEntry.js";
import { CalendarPanel } from "../world-clock/CalendarPanel.js";
import { sortedByName, campaignKey, culturesPath, entitiesPath, useRequest, worldUrl } from "./requests.js";
import "./world.css";

export default function WorldPage() {
  const [query] = useSearchParams();
  const fromUrl = query.get("campaign")?.trim();
  const campaignId = fromUrl || localStorage.getItem(campaignKey);
  const campaign = useRequest<Campaign>(campaignId ? ROUTES.campaigns + "/" + encodeURIComponent(campaignId) : null);

  useEffect(() => {
    if (fromUrl && campaign?.data?.id === fromUrl) localStorage.setItem(campaignKey, fromUrl);
  }, [fromUrl, campaign]);

  return <section className="world-feature">
    <PageHeader title={t("nav.world")} icon="world"
      actions={campaign?.data && <CalendarPanel key={campaign.data.id} campaignId={campaign.data.id} compact />} />
    {campaignId ? <RequestStatus result={campaign} /> : <p>{t("world.noCampaign")}</p>}
    {campaign?.data && <CampaignWorld key={campaign.data.id} campaignId={campaign.data.id} />}
  </section>;
}

interface EntryEditorContext {
  campaignId: string;
  cultures: NameCulture[];
  refreshCultures: () => void;
}

function CampaignWorld({ campaignId }: { campaignId: string }) {
  const { entityId } = useParams();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const culturesTab = query.get("tab") === "cultures";
  const [parent, setParent] = useState<string | null>(null);
  const [creating, setCreating] = useState<EntityType | null>(null);
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const selected = useRequest<Entity>(entityId ? entitiesPath(campaignId) + "/" + encodeURIComponent(entityId) : null, revision);
  const [cultureRevision, setCultureRevision] = useState(0);
  const cultureRequest = useRequest<NameCulture[]>(culturesPath(campaignId), cultureRevision, true, 0, true);
  const cultures = sortedByName(cultureRequest?.data ?? []);
  const refreshCultures = () => setCultureRevision(value => value + 1);
  const refresh = () => setRevision(value => value + 1);
  const open = (id?: string) => {
    setCreating(null);
    navigate(worldUrl(campaignId, id));
  };
  const start = (type: EntityType, parentId?: string | null) => {
    const entity = selected?.data;
    setParent(parentId ?? (entity?.type === "location" ? entity.id : entity?.parentId ?? null));
    setCreating(type);
  };
  const editorContext = { campaignId, cultures, refreshCultures };

  useEffect(() => { setCreating(null); setEditing(false); }, [entityId, culturesTab]);

  function showCultures(show: boolean) {
    const next = new URLSearchParams(query);
    if (show) next.set("tab", "cultures");
    else next.delete("tab");
    setQuery(next);
  }

  return <>
    <div className="world-row world-tabs" role="group" aria-label={t("nav.world")}>
      <button aria-pressed={!culturesTab} onClick={() => showCultures(false)}>{t("world.entities")}</button>
      <button aria-pressed={culturesTab} onClick={() => showCultures(true)}>{t("world.cultures")}</button>
    </div>
    {culturesTab ? <>
      <RequestStatus result={cultureRequest} />
      {cultureRequest?.data && <NameCultures campaignId={campaignId} cultures={cultures} refresh={refreshCultures} />}
    </> : <div className="world-columns">
      <WorldDirectory campaignId={campaignId} current={creating ? undefined : entityId} revision={revision}
        onCreate={creating || editing ? undefined : start} onMove={creating || editing ? undefined : refresh} />
      <div className="world-detail">
        {creating ? <>
          <EntityEditor {...editorContext} type={creating} parentId={parent}
            typePicker={<div className="world-type-strip" role="group" aria-label={t("world.type")}>
              {typeOrder.map(type => <Chip key={type} entity={type} selected={type === creating}
                onClick={() => setCreating(type)}>{typeLabel(type)}</Chip>)}
            </div>}
            onSave={entity => { refresh(); open(entity.id); }} onCancel={() => setCreating(null)} />
        </> : entityId ? <ManageEntry key={entityId} {...editorContext} entityId={entityId} revision={revision}
          editing={editing} setEditing={setEditing} onAddHere={id => start("location", id)} readerCultures={cultureRequest?.data} refresh={refresh} onDelete={() => { refresh(); open(); }} />
          : <RecentEntries campaignId={campaignId} revision={revision} onCreate={() => start("location")} />}
      </div>
    </div>}
  </>;
}

function ManageEntry({ entityId, revision, readerCultures, refresh, onDelete, onAddHere, editing, setEditing, ...editor }: EntryEditorContext & {
  entityId: string; revision: number; readerCultures?: NameCulture[]; editing: boolean; setEditing: (value: boolean) => void; onAddHere: (id: string) => void; refresh: () => void; onDelete: () => void;
}) {
  const record = useRequest<Entity>(entitiesPath(editor.campaignId) + "/" + encodeURIComponent(entityId), revision);
  if (!record?.data) return <RequestStatus result={record} />;
  const entity = record.data;
  if (editing) return <EntityEditor key={entity.version} {...editor} type={entity.type} record={entity}
    onSave={() => { setEditing(false); refresh(); }} onCancel={() => setEditing(false)} onDelete={onDelete} reload={refresh} />;
  return <WorldEntry entity={entity} onAddHere={() => onAddHere(entity.id)} revision={revision} cultures={readerCultures}
    action={<Button icon="edit" variant="primary" onClick={() => setEditing(true)}>{t("world.reader.edit")}</Button>} />;
}


function RecentEntries({ campaignId, revision, onCreate }: { campaignId: string; revision: number; onCreate: () => void }) {
  const overview = useRequest<{ recent: Entity[] }>(entitiesPath(campaignId) + "/overview", revision);
  return <section className="world-stack">
    <EmptyState icon="compass" title={t("world.selectEntity")}
      action={<Button icon="plus" onClick={onCreate}>{t("world.newEntity")}</Button>} />
    {!!overview?.data?.recent.length && <>
      <h2>{t("world.recent")}</h2>
      <CardGrid as="ul" min="12rem">{overview.data.recent.map(entry => <Card as="li" key={entry.id}
        interactive entity={entry.type} icon={entityIcon(entry.type)}
        title={<Link className="ui-card-link" to={worldUrl(campaignId, entry.id)}>{entry.name}</Link>} />)}
      </CardGrid>
    </>}
  </section>;
}
