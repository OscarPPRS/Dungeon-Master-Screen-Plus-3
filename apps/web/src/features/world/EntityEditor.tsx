import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  DEFAULT_ZONE_PROFILE, Entity, PartialZoneProfile, resolveZoneProfile,
  type EntityType, type NameCulture, type ZoneProfile,
} from "@dmsp/shared";
import { Link, useBlocker } from "react-router-dom";
import { api } from "../../core/api.js";
import { Button, Chip, Icon, IconButton, useConfirm, useToast } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { errorText as assetErrorText, paths, uploadAsset } from "../map/requests.js";
import { BodyEditor } from "./BodyEditor.js";
import { DataFields } from "./DataFields.js";
import { EntityPortrait } from "./EntityPortrait.js";
import { EntityPicker } from "./EntityPicker.js";
import { DrawName } from "./NameCultures.js";
import { dataFields, defaultData, fromForm, isDraftDirty, newEntity, splitLines, toForm } from "./entityForm.js";
import { Field, FieldErrors, MutationError, RequestStatus, fieldLabel, typeLabel, useMutation } from "./controls.js";
import { conflict, entitiesPath, remove, save, useRequest, worldUrl } from "./requests.js";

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
  const data = forms[type] ?? toForm(dataFields[type], defaultData(type));
  const setData = (fields: Record<string, unknown>) => setForms(previous => ({ ...previous, [type]: fields }));
  const [validation, setValidation] = useState("");
  const [fieldErrors, setFieldErrors] = useState(new Map<string, string>());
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
  const dirty = isDraftDirty(initial, draft, type, tags, forms, !!imageFile);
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
  const parentPath = draft.parentId ? path + "/" + encodeURIComponent(draft.parentId) : null;
  const parent = useRequest<Entity>(parentPath);
  const ancestors = useRequest<Entity[]>(parentPath && parentPath + "/ancestors");
  const places = [...(parent?.data ? [parent.data] : []), ...(ancestors?.data ?? [])];
  const inheritedFrom = type === "location" ? Object.fromEntries(Object.keys(dataFields.location.zone.fields).map(key =>
    [key, places.find(place => place.type === "location" && Object.hasOwn(place.data.zone, key))?.name])) : undefined;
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
    <header className="world-panel world-entry-header world-editor-header">
      <div className="world-stack">
        <input hidden ref={portraitInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp,image/avif"
          onChange={event => {
            if (event.target.files?.[0]) setImageFile(event.target.files[0]);
            event.target.value = "";
          }} />
        <Button className="world-upload" aria-label={t("world.portrait")} disabled={mutation.busy}
          onClick={() => portraitInput.current?.click()} onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            const file = event.dataTransfer.files[0];
            if (!mutation.busy && file?.type.startsWith("image/")) setImageFile(file);
          }}>
          {imagePreview ? <img className="world-image" alt={t("world.portrait")} src={imagePreview} /> :
            <EntityPortrait entity={{ ...draft, type } as Entity} />}
        </Button>
        {(imageFile || draft.imageAssetId) && <IconButton icon="close" label={t("world.removePortrait")}
          disabled={mutation.busy} onClick={() => {
            setImageFile(null);
            setDraft(previous => ({ ...previous, imageAssetId: null }));
          }} />}
      </div>
      <div className="world-entry-title">
        {places.length > 0 && <nav className="world-ancestry" aria-label={t("world.breadcrumb")}>
          <ol>{[...places].reverse().map(place => <li key={place.id}>
            <Link to={worldUrl(campaignId, place.id)}>{place.name}</Link>
          </li>)}</ol>
        </nav>}
        <h2>{record?.name ?? t("world.newEntity")}</h2>
        <Chip entity={type}>{typeLabel(type)}</Chip>
        {typePicker}
      </div>
    </header>
    <form ref={form} className="world-stack" onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!mutation.busy) form.current?.requestSubmit();
      }
      if (event.key === "Escape" && !event.defaultPrevented && onCancel &&
        !(event.target as Element).closest("details[open], .world-picker, .world-book-picker")) {
        event.preventDefault();
        void cancel();
      }
    }} onSubmit={event => {
      event.preventDefault();
      setValidation("");
      setFieldErrors(new Map());
      const keepMine = overwrite.current;
      overwrite.current = false;
      let fields;
      try {
        fields = fromForm(dataFields[type], data);
      } catch {
        setFieldErrors(new Map([["statblock", t("world.invalidJson")]]));
        setValidation(t("world.invalidJson"));
        return;
      }
      const result = Entity.safeParse({ ...draft, type, name: draft.name.trim(), tags: splitLines(tags), data: fields });
      if (!result.success) {
        const errors = new Map<string, string>();
        setValidation(result.error.issues.map(issue => {
          const key = [...issue.path].reverse().find(part => typeof part === "string");
          if (typeof key === "string") errors.set(key, issue.message);
          return (typeof key === "string" ? fieldLabel(key) ?? key : t("world.invalidData")) + " · " + issue.message;
        }).join("\n"));
        setFieldErrors(errors);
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
        {validation && <p id="world-entry-validation" className="world-validation" role="alert">{validation}</p>}
        <MutationError error={mutation.error} reload={reload} />
        {conflict(mutation.error) && detailPath && <Button onClick={() => {
          overwrite.current = true;
          form.current?.requestSubmit();
          overwrite.current = false;
        }}>{t("world.overwrite")}</Button>}
      </div>
      <FieldErrors.Provider value={fieldErrors}>
      <fieldset disabled={mutation.busy} className="world-stack world-plain">
        <section className="world-panel world-stack">
          <div className="world-fields">
            <div className="world-name-edit">
              <Field name="name"><input autoFocus required value={draft.name} onChange={event => setDraft(previous => ({ ...previous, name: event.target.value }))} /></Field>
              {type === "npc" && <DrawName compact campaignId={campaignId} cultures={cultures} refresh={refreshCultures}
                defaultCultureId={parentZone?.data?.nameCultureId}
                onDraw={name => setDraft(previous => ({ ...previous, name }))} />}
            </div>
            <div className="world-field">
              <span>{t(type === "location" ? "world.field.parentId" : "world.currentLocation")}</span>
              <EntityPicker campaignId={campaignId} label={t(type === "location" ? "world.field.parentId" : "world.currentLocation")} value={draft.parentId}
                types={["location"]} excludeId={draft.id} onChange={parentId => setDraft(previous => ({ ...previous, parentId }))} />
            </div>
            <Field name="summary"><textarea rows={3} value={draft.summary} onChange={event => setDraft(previous => ({ ...previous, summary: event.target.value }))} /></Field>
            <Field name="tags"><textarea rows={3} value={tags} onChange={event => setTags(event.target.value)} /></Field>
          </div>
        </section>
        <section className="world-panel world-stack" aria-describedby={validation ? "world-entry-validation" : undefined}>
          <h3>{t("world.details")}</h3>
          {type === "location" && (savedZone?.error || parentZone?.error) &&
            <p role="alert">{savedZone?.error ?? parentZone?.error}</p>}
          <DataFields campaignId={campaignId} cultures={cultures} fields={dataFields[type]} form={data}
            onChange={setData} effective={effective} inheritedFrom={inheritedFrom} />
        </section>
        <BodyEditor campaignId={campaignId} body={draft.body} onChange={body => setDraft(previous => ({ ...previous, body }))} />
        <div className="world-row world-editor-actions">
          <Button type="submit" variant="primary" disabled={!draft.name.trim()}>{t("world.save")}</Button>
          {onCancel && <Button onClick={() => void cancel()}>{t("world.cancel")}</Button>}
          {record && detailPath && onDelete && <details className="world-overflow world-delete-entry">
            <summary aria-label={t("world.actions")}><Icon name="more" /></summary>
            <div className="world-panel world-editor-overflow">
              <Button icon="delete" variant="danger" onClick={async () => {
                if (!await confirm({ title: t("world.confirmDelete"), message: record.name, tone: "danger",
                  confirmLabel: t("world.deleteEntity") })) return;
                void mutation.run(async () => {
                  await remove(detailPath, record.version);
                  finished.current = true;
                  if (mounted.current) onDelete();
                });
              }}>{t("world.deleteEntity")}</Button>
            </div>
          </details>}
        </div>
      </fieldset>
      </FieldErrors.Provider>
    </form>
  </article>;
}
