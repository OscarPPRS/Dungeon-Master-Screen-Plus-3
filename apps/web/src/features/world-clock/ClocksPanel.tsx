import { useState } from "react";
import { newUuid } from "@dmsp/shared";
import { Badge, Button, EmptyState, IconButton, useConfirm } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { MutationError, RequestStatus, useMutation } from "../world/controls.js";
import { save, useRequest } from "../world/requests.js";
import { Label, NumberField, submitForm } from "./CalendarPanel.js";
import { History, worldClockPath } from "./History.js";

type Clock = { id: string; version: number; name: string; segments: number; filled: number };

export function ClocksPanel({ campaignId, entityId }: { campaignId: string; entityId: string }) {
  const base = worldClockPath(campaignId) + "/entities/" + encodeURIComponent(entityId);
  const path = base + "/clocks";
  const [revision, setRevision] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [dialog, confirm] = useConfirm();
  const [name, setName] = useState("");
  const [segments, setSegments] = useState(4);
  const result = useRequest<Clock[]>(path, revision, true);
  const mutation = useMutation();
  const refresh = () => setRevision(value => value + 1);

  function act(clock: Clock, action: { action: "adjust"; delta: -1 | 1 } | { action: "set"; filled: number } | { action: "archive" }) {
    void mutation.run(async () => {
      await save(path + "/" + clock.id + "/actions", { ...action, version: clock.version });
      refresh();
    });
  }

  return <section className="world-panel world-stack">
    {dialog}
    <div className="world-heading">
      <h3>{t("clock.title")}</h3>
      <Button icon="plus" onClick={() => setShowCreate(!showCreate)}>{t("clock.create")}</Button>
    </div>
    <RequestStatus result={result} />
    {result?.data?.length === 0 && <EmptyState compact icon="sessions" title={t("clock.noClocks")} />}
    <MutationError error={mutation.error} reload={refresh} />
    {!!result?.data?.length && <ul>
      {result.data.map(clock => <li key={clock.id} className="world-stack">
        <div className="world-row">
          <strong>{clock.name}</strong>
          <ClockFace clock={clock} busy={mutation.busy} setFilled={filled => act(clock, { action: "set", filled })} />
          <span>{clock.filled}/{clock.segments}</span>
          {clock.filled === clock.segments && <Badge tone="ok" icon="check" className="anim-pop">{t("clock.complete")}</Badge>}
        </div>
        <div className="world-row">
          <IconButton icon="minus" label={t("clock.minus")} disabled={mutation.busy || clock.filled === 0}
            onClick={() => act(clock, { action: "adjust", delta: -1 })} />
          <IconButton icon="plus" label={t("clock.plus")} disabled={mutation.busy || clock.filled === clock.segments}
            onClick={() => act(clock, { action: "adjust", delta: 1 })} />
          <IconButton icon="delete" label={t("clock.archive")} disabled={mutation.busy} onClick={async () => {
            if (await confirm({ title: t("clock.confirmArchive"), message: clock.name, tone: "danger" })) act(clock, { action: "archive" });
          }} />
        </div>
      </li>)}
    </ul>}
    {showCreate && <form className="world-row" onSubmit={submitForm(() => {
      void mutation.run(async () => {
        await save(path, { id: newUuid(), name: name.trim(), segments });
        setName("");
        setShowCreate(false);
        refresh();
      });
    })}>
      <Label label={t("world.field.name")}><input required maxLength={120} value={name}
        onChange={event => setName(event.target.value)} /></Label>
      <NumberField label={t("clock.segments")} min={2} max={24} value={segments} change={setSegments} />
      <Button type="submit" variant="primary" disabled={mutation.busy || !name.trim()}>{t("clock.create")}</Button>
    </form>}
    <History path={base} revision={revision} />
  </section>;
}


function ClockFace({ clock, busy, setFilled }: { clock: Clock; busy: boolean; setFilled: (value: number) => void }) {
  function edge(index: number) {
    const angle = 2 * Math.PI * index / clock.segments;
    return `${50 + 47 * Math.sin(angle)},${50 - 47 * Math.cos(angle)}`;
  }

  return <svg className="world-clock-face" viewBox="0 0 100 100" role="group" aria-label={clock.name}>
    {Array.from({ length: clock.segments }, (_, index) => {
      const filled = index + 1;
      const change = () => { if (!busy && filled !== clock.filled) setFilled(filled); };
      return <path key={index} d={`M50,50 L${edge(index)} A47,47 0 0,1 ${edge(filled)} Z`}
        className={index < clock.filled ? "is-filled" : undefined} role="button"
        aria-label={t("clock.fillTo").replace("{number}", String(filled))} aria-disabled={busy} tabIndex={busy ? -1 : 0}
        onClick={change} onKeyDown={event => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); change(); }
        }} />;
    })}
  </svg>;
}
