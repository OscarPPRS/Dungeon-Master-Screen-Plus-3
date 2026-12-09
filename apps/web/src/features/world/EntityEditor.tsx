import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_ZONE_PROFILE, Entity, PartialZoneProfile, resolveZoneProfile,
  type EntityType, type NameCulture, type ZoneProfile,
} from "@dmsp/shared";
import { Link, useBlocker } from "react-router-dom";
import { api } from "../../core/api.js";
import { Button, IconButton, useConfirm, useToast } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { errorText as assetErrorText, paths, uploadAsset } from "../map/requests.js";
import { BodyEditor } from "./BodyEditor.js";
import { DataFields } from "./DataFields.js";
import { EntityPicker } from "./EntityPicker.js";
import { DrawName } from "./NameCultures.js";
import { dataFields, fromForm, newEntity, splitLines, toForm } from "./entityForm.js";
import { Field, MutationError, RequestStatus, fieldLabel, typeLabel, useMutation } from "./controls.js";
import { conflict, entitiesPath, entityImageUrl, remove, save, useRequest, worldUrl } from "./requests.js";

interface EditorProps {
  campaignId: string;
  type: EntityType;
  record?: Entity;
  parentId?: string | null;
  typePicker?: ReactNode;
  cultures: NameCulture[];
  refreshCultures: () => void;
  onSave: (entity: Entity) => void;
  onDelete?: () => void;
  onCancel?: () => void;
  reload?: () => void;
}
export function EntityEditor({ campaignId, type, record, parentId, typePicker, cultures, refreshCultures, onSave, onDelete, onCancel, reload }: EditorProps) {
  const [initial] = useState(() => record ?? { ...newEntity(campaignId, type), parentId: parentId ?? null });
  const [draft, setDraft] = useState(initial);
  const [tags, setTags] = useState(initial.tags.join("\n"));
  const baseline = toForm(dataFields[initial.type], initial.data);
  const [forms, setForms] = useState(() => ({ [initial.type]: baseline }));
  const data = forms[type] ?? toForm(dataFields[type], newEntity(campaignId, type).data);
  const setData = (fields: Record<string, unknown>) => setForms(previous => ({ ...previous, [type]: fields }));
  const [validation, setValidation] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>();
  const mutation = useMutation();
  const mounted = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const portraitInput = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const overwrite = useRef(false);
  const [dialog, confirm] = useConfirm();
  const toast = useToast();
  const dirty = type !== initial.type || JSON.stringify(draft) !== JSON.stringify(initial)
    || tags !== initial.tags.join("\n") || JSON.stringify(data) !== JSON.stringify(baseline) || !!imageFile;
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    !finished.current && (dirty || mutation.busy) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    let active = true;
    void confirm({ title: t("world.discardPrompt"), tone: "danger", cancelLabel: t("world.keepEditing"),
      confirmLabel: t("world.discard") }).then(discard => {
      if (!active) return;
      if (discard) blocker.proceed();
      else blocker.reset();
    });
    return () => { active = false; };
  }, [blocker, confirm]);
  useEffect(() => {
    if (!dirty && !mutation.busy) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      if (finished.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, mutation.busy]);
  useEffect(() => {
    if (mutation.error || validation) feedback.current?.scrollIntoView?.({ block: "nearest" });
  }, [mutation.error, validation]);

  async function cancel() {
    if (mutation.busy) return;
    if (dirty && !await confirm({ title: t("world.discardPrompt"), tone: "danger",
      cancelLabel: t("world.keepEditing"), confirmLabel: t("world.discard") })) return;
    onCancel?.();
  }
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
    {dialog}
    <header>
      {ancestors?.data?.length ? <div className="world-row world-breadcrumb" aria-label={t("world.breadcrumb")}>
        {[...ancestors.data].reverse().map(place => <Link key={place.id} to={worldUrl(campaignId, place.id)}>{place.name}</Link>)}
      </div> : null}
      <h2>{record?.name ?? t("world.newEntity")}</h2>
      <p className="world-muted">{typeLabel(type)}</p>
      {typePicker}
    </header>
    <form ref={form} className="world-stack" onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!mutation.busy) form.current?.requestSubmit();
      }
      if (event.key === "Escape" && !event.defaultPrevented && onCancel) {
        event.preventDefault();
        void cancel();
      }
    }} onSubmit={event => {
      event.preventDefault();
      setValidation("");
      const keepMine = overwrite.current;
      overwrite.current = false;
      let fields;
      try {
        fields = fromForm(dataFields[type], data);
      } catch {
        setValidation(t("world.invalidJson"));
        return;
      }
      const result = Entity.safeParse({ ...draft, type, name: draft.name.trim(), tags: splitLines(tags), data: fields });
      if (!result.success) {
        setValidation(result.error.issues.map(issue => {
          const key = [...issue.path].reverse().find(part => typeof part === "string");
          return (typeof key === "string" ? fieldLabel(key) ?? key : t("world.invalidData")) + " · " + issue.message;
        }).join("\n"));
        return;
      }
      void mutation.run(async () => {
        const entity = result.data;
        if (keepMine && detailPath) entity.version = (await api<Entity>(detailPath)).version;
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
        if (mounted.current) {
          finished.current = true;
          toast.success(t("world.saved"));
          onSave(updated);
        }
      });
    }}>
      <div ref={feedback} className={(mutation.error || validation) ? "world-editor-feedback world-panel" : undefined}>
        {validation && <p className="world-validation" role="alert">{validation}</p>}
        <MutationError error={mutation.error} reload={reload} />
        {conflict(mutation.error) && detailPath && <Button onClick={() => {
          overwrite.current = true;
          form.current?.requestSubmit();
          overwrite.current = false;
        }}>{t("world.overwrite")}</Button>}
      </div>
      <fieldset disabled={mutation.busy} className="world-stack world-plain">
        <section className="world-panel world-stack">
          <div className="world-fields">
            <Field name="name"><input autoFocus required value={draft.name} onChange={event => setDraft(previous => ({ ...previous, name: event.target.value }))} /></Field>
            <div className="world-field">
              <span>{t(type === "location" ? "world.field.parentId" : "world.currentLocation")}</span>
              <EntityPicker campaignId={campaignId} label={t(type === "location" ? "world.field.parentId" : "world.currentLocation")} value={draft.parentId}
                types={["location"]} excludeId={draft.id} onChange={parentId => setDraft(previous => ({ ...previous, parentId }))} />
            </div>
            <Field name="summary"><textarea rows={3} value={draft.summary} onChange={event => setDraft(previous => ({ ...previous, summary: event.target.value }))} /></Field>
            <Field name="tags"><textarea rows={3} value={tags} onChange={event => setTags(event.target.value)} /></Field>
            <div className="world-field">
              <input hidden ref={portraitInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
                onChange={event => {
                  if (event.target.files?.[0]) setImageFile(event.target.files[0]);
                  event.target.value = "";
                }} />
              <Button icon="user" onClick={() => portraitInput.current?.click()} onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  const file = event.dataTransfer.files[0];
                  if (file?.type.startsWith("image/")) setImageFile(file);
                }}>{t("world.portrait")}</Button>
            </div>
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
          <DataFields campaignId={campaignId} cultures={cultures} fields={dataFields[type]} form={data}
            onChange={setData} effective={effective} />
        </section>
        <BodyEditor campaignId={campaignId} body={draft.body} onChange={body => setDraft(previous => ({ ...previous, body }))} />
        <div className="world-row world-editor-actions">
          <Button type="submit" variant="primary" disabled={!draft.name.trim()}>{t("world.save")}</Button>
          {onCancel && <Button onClick={() => void cancel()}>{t("world.cancel")}</Button>}
          {record && detailPath && onDelete && <IconButton icon="delete" label={t("world.deleteEntity")} onClick={async () => {
            if (!await confirm({ title: t("world.confirmDelete"), message: record.name, tone: "danger",
              confirmLabel: t("world.deleteEntity") })) return;
            void mutation.run(async () => {
              await remove(detailPath, record.version);
              finished.current = true;
              if (mounted.current) onDelete();
            });
          }} />}
        </div>
      </fieldset>
    </form>
  </article>;
}
