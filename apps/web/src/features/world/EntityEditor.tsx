import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_ZONE_PROFILE, Entity, PartialZoneProfile, resolveZoneProfile,
  type EntityType, type NameCulture, type ZoneProfile,
} from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { errorText as assetErrorText, paths, uploadAsset } from "../map/requests.js";
import { BodyEditor } from "./BodyEditor.js";
import { DataFields } from "./DataFields.js";
import { EntityPicker } from "./EntityPicker.js";
import { DrawName } from "./NameCultures.js";
import { dataFields, fromForm, newEntity, splitLines, toForm } from "./entityForm.js";
import { Field, MutationError, RequestStatus, fieldLabel, typeLabel, useMutation } from "./controls.js";
import { sortedByName, entitiesPath, entityImageUrl, remove, save, useRequest, worldUrl } from "./requests.js";

interface EditorProps {
  campaignId: string;
  type: EntityType;
  record?: Entity;
  cultures: NameCulture[];
  refreshCultures: () => void;
  onSave: (entity: Entity) => void;
  onDelete?: () => void;
  onCancel?: () => void;
  reload?: () => void;
}
export function EntityEditor({ campaignId, type, record, cultures, refreshCultures, onSave, onDelete, onCancel, reload }: EditorProps) {
  const [initial] = useState(() => record ?? newEntity(campaignId, type));
  const [draft, setDraft] = useState(initial);
  const [tags, setTags] = useState(initial.tags.join("\n"));
  const [data, setData] = useState(() => toForm(dataFields[type], initial.data));
  const [validation, setValidation] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>();
  const mutation = useMutation();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!imageFile) {
      setImagePreview(undefined);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);
  const path = entitiesPath(campaignId);
  const detailPath = record ? path + "/" + record.id : null;
  const ancestors = useRequest<Entity[]>(detailPath && detailPath + "/ancestors");
  const savedZone = useRequest<ZoneProfile>(record?.type === "location" ? detailPath + "/zone" : null);
  const parentZone = useRequest<ZoneProfile>((type === "location" || type === "npc") && draft.parentId ? path + "/" + draft.parentId + "/zone" : null);
  const zone = type === "location" ? PartialZoneProfile.safeParse(fromForm(dataFields.location.zone.fields, data.zone as Record<string, unknown>)) : null;
  const savedOverrides = record?.type === "location" ? record.data.zone : undefined;
  const unchangedZone = draft.parentId === record?.parentId && zone?.success &&
    Object.keys(dataFields.location.zone.fields).every(key => {
      const field = key as keyof ZoneProfile;
      return JSON.stringify(zone.data[field]) === JSON.stringify(savedOverrides?.[field]);
    });
  const parentEffective = draft.parentId ? parentZone?.data : DEFAULT_ZONE_PROFILE;
  const effective = unchangedZone ? savedZone?.data
    : zone?.success && parentEffective ? resolveZoneProfile([zone.data], parentEffective) : undefined;

  return <article className="world-stack">
    <header>
      {ancestors?.data?.length ? <div className="world-row world-breadcrumb" aria-label={t("world.breadcrumb")}>
        {[...ancestors.data].reverse().map(place => <Link key={place.id} to={worldUrl(campaignId, place.id)}>{place.name}</Link>)}
      </div> : null}
      <h2>{record?.name ?? t("world.newEntity")}</h2>
      <p className="world-muted">{typeLabel(type)}</p>
    </header>
    <form className="world-stack" onSubmit={event => {
      event.preventDefault();
      setValidation("");
      let fields;
      try {
        fields = fromForm(dataFields[type], data);
      } catch {
        setValidation(t("world.invalidJson"));
        return;
      }
      const result = Entity.safeParse({ ...draft, name: draft.name.trim(), tags: splitLines(tags), data: fields });
      if (!result.success) {
        setValidation(result.error.issues.map(issue => {
          const key = [...issue.path].reverse().find(part => typeof part === "string");
          return (typeof key === "string" ? fieldLabel(key) ?? key : t("world.invalidData")) + " · " + issue.message;
        }).join("\n"));
        return;
      }
      void mutation.run(async () => {
        const entity = result.data;
        if (imageFile) {
          try {
            const asset = await uploadAsset(paths(campaignId).assets, imageFile);
            entity.imageAssetId = asset.id;
            setDraft(previous => ({ ...previous, imageAssetId: asset.id }));
            setImageFile(null);
          } catch (error) {
            setValidation(assetErrorText(error));
            return;
          }
        }
        const updated = await save<Entity>(detailPath ?? path, entity, !!record);
        if (mounted.current) onSave(updated);
      });
    }}>
      <fieldset disabled={mutation.busy} className="world-stack world-plain">
        <section className="world-panel world-stack">
          <div className="world-fields">
            <Field name="name"><input required value={draft.name} onChange={event => setDraft(previous => ({ ...previous, name: event.target.value }))} /></Field>
            <div className="world-field">
              <span>{t(type === "location" ? "world.field.parentId" : "world.currentLocation")}</span>
              <EntityPicker campaignId={campaignId} label={t(type === "location" ? "world.field.parentId" : "world.currentLocation")} value={draft.parentId}
                types={["location"]} excludeId={draft.id} onChange={parentId => setDraft(previous => ({ ...previous, parentId }))} />
            </div>
            <Field name="summary"><textarea rows={3} value={draft.summary} onChange={event => setDraft(previous => ({ ...previous, summary: event.target.value }))} /></Field>
            <Field name="tags"><textarea rows={3} value={tags} onChange={event => setTags(event.target.value)} /></Field>
            <label className="world-field">{t("world.portrait")}<input type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
              onChange={event => {
                if (event.target.files?.[0]) setImageFile(event.target.files[0]);
                event.target.value = "";
              }} /></label>
          </div>
          {(imageFile || draft.imageAssetId) && <div className="world-stack">
            {(imagePreview || draft.imageAssetId) && <img className="world-image" alt={draft.name || t("world.portrait")}
              src={imagePreview ?? entityImageUrl(campaignId, draft.imageAssetId!)} />}
            <button type="button" onClick={() => {
              setImageFile(null);
              setDraft(previous => ({ ...previous, imageAssetId: null }));
            }}>{t("world.removePortrait")}</button>
          </div>}
          {type === "npc" && <DrawName campaignId={campaignId} cultures={cultures} refresh={refreshCultures}
            defaultCultureId={parentZone?.data?.nameCultureId}
            onDraw={name => setDraft(previous => ({ ...previous, name }))} />}
        </section>
        <section className="world-panel world-stack">
          <h3>{t("world.details")}</h3>
          {type === "location" && (savedZone?.error || parentZone?.error) &&
            <p role="alert">{savedZone?.error ?? parentZone?.error}</p>}
          {type === "location" && <p className="world-muted">{t("world.zoneSetup")}</p>}
          <DataFields campaignId={campaignId} cultures={cultures} fields={dataFields[type]} form={data}
            onChange={setData} effective={effective} />
        </section>
        <BodyEditor campaignId={campaignId} body={draft.body} onChange={body => setDraft(previous => ({ ...previous, body }))} />
        <div className="world-row">
          <button className="world-primary" disabled={!draft.name.trim()}>{t("world.save")}</button>
          {record && detailPath && onDelete && <button type="button" onClick={() => {
            if (!window.confirm(t("world.confirmDelete") + "\n\n" + record.name)) return;
            void mutation.run(async () => {
              await remove(detailPath, record.version);
              if (mounted.current) onDelete();
            });
          }}>{t("world.deleteEntity")}</button>}
          {onCancel && <button type="button" onClick={onCancel}>{t("world.cancel")}</button>}
        </div>
      </fieldset>
      {validation && <p className="world-validation" role="alert">{validation}</p>}
      <MutationError error={mutation.error} reload={reload} />
    </form>
    {detailPath && <RelatedEntities campaignId={campaignId} path={detailPath} />}
  </article>;
}

function RelatedEntities({ campaignId, path }: { campaignId: string; path: string }) {
  const contains = useRequest<Entity[]>(path + "/children");
  const backlinks = useRequest<{ entity: Entity; labels: string[] }[]>(path + "/backlinks");
  return <div className="world-fields">
    <section className="world-panel">
      <h3>{t("world.contains")}</h3>
      <RequestStatus result={contains} empty={!contains?.data?.length} />
      <ul className="world-links">{sortedByName(contains?.data ?? []).map(entity => <li key={entity.id}>
        <Link to={worldUrl(campaignId, entity.id)}>{entity.name}<small>{typeLabel(entity.type)}</small></Link>
      </li>)}</ul>
    </section>
    <section className="world-panel">
      <h3>{t("world.backlinks")}</h3>
      <RequestStatus result={backlinks} empty={!backlinks?.data?.length} />
      <ul className="world-links">{backlinks?.data?.map(({ entity, labels }) => <li key={entity.id}>
        <Link to={worldUrl(campaignId, entity.id)}>{entity.name}</Link> <small>{labels.join(", ")}</small>
      </li>)}</ul>
    </section>
  </div>;
}
