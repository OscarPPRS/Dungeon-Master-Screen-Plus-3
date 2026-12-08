import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ROUTES, type Campaign, type Entity, type EntityType, type NameCulture } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel, typeOrder } from "./controls.js";
import { EntityEditor } from "./EntityEditor.js";
import { NameCultures } from "./NameCultures.js";
import { WorldDirectory } from "./WorldDirectory.js";
import { WorldEntry } from "./WorldEntry.js";
import { worldReaderMessages as copy } from "./messages.js";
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
    <header className="world-heading">
      <h1>{t("nav.world")}</h1>
      <div className="world-context">
        {campaign?.data && <strong>{campaign.data.name}</strong>}
        <Link to="/manage/campaigns">{t("campaigns.choose")}</Link>
      </div>
    </header>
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
  const [creating, setCreating] = useState<EntityType | null>(null);
  const [revision, setRevision] = useState(0);
  const [cultureRevision, setCultureRevision] = useState(0);
  const cultureRequest = useRequest<NameCulture[]>(culturesPath(campaignId), cultureRevision, true, 0, true);
  const cultures = sortedByName(cultureRequest?.data ?? []);
  const refreshCultures = () => setCultureRevision(value => value + 1);
  const refresh = () => setRevision(value => value + 1);
  const open = (id?: string) => {
    setCreating(null);
    navigate(worldUrl(campaignId, id));
  };
  const editorContext = { campaignId, cultures, refreshCultures };

  useEffect(() => setCreating(null), [entityId, culturesTab]);

  function showCultures(show: boolean) {
    const next = new URLSearchParams(query);
    if (show) next.set("tab", "cultures");
    else next.delete("tab");
    setQuery(next);
  }

  return <>
    <CalendarPanel campaignId={campaignId} />
    <div className="world-row world-tabs" role="group" aria-label={t("nav.world")}>
      <button aria-pressed={!culturesTab} onClick={() => showCultures(false)}>{t("world.entities")}</button>
      <button aria-pressed={culturesTab} onClick={() => showCultures(true)}>{t("world.cultures")}</button>
    </div>
    {culturesTab ? <>
      <RequestStatus result={cultureRequest} />
      {cultureRequest?.data && <NameCultures campaignId={campaignId} cultures={cultures} refresh={refreshCultures} />}
    </> : <div className="world-columns">
      <WorldDirectory campaignId={campaignId} current={creating ? undefined : entityId} revision={revision}
        onCreate={setCreating} onNavigate={() => setCreating(null)} />
      <div className="world-detail">
        {creating ? <>
          <label className="world-field world-panel">{t("world.type")}
            <select value={creating} onChange={event => setCreating(event.target.value as EntityType)}>
              {typeOrder.map(option => <option key={option} value={option}>{typeLabel(option)}</option>)}
            </select>
          </label>
          <EntityEditor key={creating} {...editorContext} type={creating}
            onSave={entity => { refresh(); open(entity.id); }} onCancel={() => setCreating(null)} />
        </> : entityId ? <ManageEntry key={entityId} {...editorContext} entityId={entityId} revision={revision}
          readerCultures={cultureRequest?.data} refresh={refresh} onDelete={() => { refresh(); open(); }} />
          : <p className="world-panel world-muted">{t("world.selectEntity")}</p>}
      </div>
    </div>}
  </>;
}

function ManageEntry({ entityId, revision, readerCultures, refresh, onDelete, ...editor }: EntryEditorContext & {
  entityId: string; revision: number; readerCultures?: NameCulture[]; refresh: () => void; onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const record = useRequest<Entity>(entitiesPath(editor.campaignId) + "/" + encodeURIComponent(entityId), revision);
  if (!record?.data) return <RequestStatus result={record} />;
  const entity = record.data;
  if (editing) return <EntityEditor key={entity.version} {...editor} type={entity.type} record={entity}
    onSave={() => { setEditing(false); refresh(); }} onCancel={() => setEditing(false)} onDelete={onDelete} reload={refresh} />;
  return <WorldEntry entity={entity} revision={revision} cultures={readerCultures}
    action={<button className="world-primary" type="button" onClick={() => setEditing(true)}>{copy.edit}</button>} />;
}
