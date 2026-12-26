import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ROUTES, newSyncFields, type Campaign, type Entity, type EntityType, type NameCulture } from "@dmsp/shared";
import { Button, Chip, Icon, IconButton, PageHeader, useToast } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { RequestStatus, typeLabel, typeOrder } from "./controls.js";
import { hasList } from "../tables/from-document.js";
import { duplicateEntity } from "./duplicate.js";
import { EntityEditor } from "./EntityEditor.js";
import { NameCultures } from "./NameCultures.js";
import { WorldDirectory } from "./WorldDirectory.js";
import { directoryFilter, filteredType } from "./directory-filter.js";
import { RecentEntries } from "./RecentEntries.js";
import { WorldEntry } from "./WorldEntry.js";
import { CalendarPanel } from "../world-clock/CalendarPanel.js";
import { sortedByName, campaignKey, culturesPath, entitiesPath, errorText, save, useRequest, worldUrl } from "./requests.js";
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
    {campaign?.data ? <CampaignWorld key={campaign.data.id} campaignId={campaign.data.id} /> : <>
      <PageHeader title={t("nav.world")} />
      {campaignId ? <RequestStatus result={campaign} /> : <p>{t("world.noCampaign")}</p>}
    </>}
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
    navigate(worldUrl(campaignId, id) + directoryFilter(query));
  };
  const start = (type: EntityType, parentId?: string | null) => {
    const entity = selected?.data;
    setParent(parentId ?? (entity?.type === "location" ? entity.id : entity?.parentId ?? null));
    setCreating(type);
  };
  const editorContext = { campaignId, cultures, refreshCultures };

  useEffect(() => { setCreating(null); setEditing(false); }, [entityId, culturesTab]);
  // Quick add from the campaign home: /manage/world?new=npc opens the editor with that type.
  const quickAdd = query.get("new");
  useEffect(() => {
    if (!quickAdd) return;
    if ((typeOrder as readonly string[]).includes(quickAdd)) { setParent(query.get("parent")); setCreating(quickAdd as EntityType); }
    setQuery(previous => {
      const next = new URLSearchParams(previous);
      next.delete("new");
      next.delete("parent");
      return next;
    }, { replace: true });
  }, [quickAdd, setQuery]);

  function showCultures(show: boolean) {
    const next = new URLSearchParams(query);
    if (show) next.set("tab", "cultures");
    else next.delete("tab");
    setQuery(next);
  }

  return <>
    <PageHeader title={t("nav.world")}
      tabs={<div className="ui-segmented" role="group" aria-label={t("nav.world")}>
        <Button variant="ghost" aria-pressed={!culturesTab} onClick={() => showCultures(false)}>{t("world.entities")}</Button>
        <Button variant="ghost" aria-pressed={culturesTab} onClick={() => showCultures(true)}>{t("world.cultures")}</Button>
      </div>}
      actions={<>
        <CalendarPanel campaignId={campaignId} compact />
        {!culturesTab && !creating && !editing && <Button variant="primary" icon="plus"
          onClick={() => start(filteredType(query) ?? "location")}>{t("world.newEntry")}</Button>}
      </>} />
    {culturesTab ? <>
      <RequestStatus result={cultureRequest} />
      {cultureRequest?.data && <NameCultures campaignId={campaignId} cultures={cultures} refresh={refreshCultures} />}
    </> : <div className="world-columns">
      <WorldDirectory campaignId={campaignId} current={creating ? undefined : entityId} revision={revision} />
      <div className="world-detail">
        {creating ? <>
          <EntityEditor {...editorContext} type={creating} parentId={parent}
            typePicker={<div className="world-type-strip" role="group" aria-label={t("world.type")}>
              {typeOrder.map(type => <Chip key={type} entity={type} selected={type === creating}
                onClick={() => setCreating(type)}>{typeLabel(type)}</Chip>)}
            </div>}
            onSave={entity => { refresh(); open(entity.id); }} onCancel={() => setCreating(null)} />
        </> : entityId ? <ManageEntry key={entityId} {...editorContext} record={selected} revision={revision}
          editing={editing} setEditing={setEditing} onAddHere={id => start("location", id)} open={open} readerCultures={cultureRequest?.data} refresh={refresh} onDelete={() => { refresh(); open(); }} />
          : <RecentEntries campaignId={campaignId} revision={revision}/>}
      </div>
    </div>}
  </>;
}

function ManageEntry({ record, revision, readerCultures, refresh, onDelete, onAddHere, editing, setEditing, open, ...editor }: EntryEditorContext & {
  record: ReturnType<typeof useRequest<Entity>>; revision: number; readerCultures?: NameCulture[]; editing: boolean; setEditing: (value: boolean) => void; onAddHere: (id: string) => void; open: (id?: string) => void; refresh: () => void; onDelete: () => void;
}) {
  const path = entitiesPath(editor.campaignId);
  const toast = useToast();
  const [copying, setCopying] = useState(false);
  if (!record?.data) return <RequestStatus result={record} />;
  const entity = record.data;
  async function duplicate() {
    setCopying(true);
    try {
      const copy = await save<Entity>(path, duplicateEntity(entity, t("world.copyName").replace("{name}", entity.name)));
      refresh();
      open(copy.id);
      toast.success(t("world.duplicated").replace("{name}", copy.name));
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setCopying(false);
    }
  }
  if (editing) return <EntityEditor key={entity.version} {...editor} type={entity.type} record={entity}
    onSave={() => { setEditing(false); refresh(); }} onCancel={() => setEditing(false)} onDelete={onDelete} reload={refresh} />;
  return <WorldEntry entity={entity} onAddHere={() => onAddHere(entity.id)} revision={revision} cultures={readerCultures}
    action={<div className="world-row">
      <Button icon="edit" onClick={() => setEditing(true)}>{t("world.reader.edit")}</Button>
      <IconButton icon="copy" label={t("world.duplicate")} disabled={copying} onClick={() => void duplicate()} />
      {entity.type === "document" && hasList(entity.body) && <Link className="ui-button ui-secondary" to={"/manage/generators?" +
        new URLSearchParams({ campaign: entity.campaignId, fromDocument: entity.id })}><Icon name="dice" />{t("world.toTable")}</Link>}
    </div>} />;
}
