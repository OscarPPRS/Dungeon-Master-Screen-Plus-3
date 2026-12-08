import { useState } from "react";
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
  const [name, setName] = useState("");
  const [segments, setSegments] = useState(4);
  const result = useRequest<Clock[]>(path, revision, true);
  const mutation = useMutation();
  const refresh = () => setRevision(value => value + 1);

  function act(clock: Clock, action: { action: "adjust"; delta: -1 | 1 } | { action: "archive" }) {
    void mutation.run(async () => {
      await save(path + "/" + clock.id + "/actions", { ...action, version: clock.version });
      refresh();
    });
  }

  return <section className="world-panel world-stack">
    <h3>{t("clock.title")}</h3>
    <RequestStatus result={result} empty={!result?.data?.length} />
    <MutationError error={mutation.error} reload={refresh} />
    {!!result?.data?.length && <ul>
      {result.data.map(clock => <li key={clock.id} className="world-stack">
        <div className="world-row">
          <strong>{clock.name}</strong>
          <progress aria-label={clock.name} value={clock.filled} max={clock.segments} />
          <span>{clock.filled}/{clock.segments}</span>
          {clock.filled === clock.segments && <span>{t("clock.complete")}</span>}
        </div>
        <div className="world-row">
          <button type="button" disabled={mutation.busy || clock.filled === 0}
            onClick={() => act(clock, { action: "adjust", delta: -1 })}>{t("clock.minus")}</button>
          <button type="button" disabled={mutation.busy || clock.filled === clock.segments}
            onClick={() => act(clock, { action: "adjust", delta: 1 })}>{t("clock.plus")}</button>
          <button type="button" disabled={mutation.busy} onClick={() => {
            if (window.confirm(t("clock.confirmArchive"))) act(clock, { action: "archive" });
          }}>{t("clock.archive")}</button>
        </div>
      </li>)}
    </ul>}
    <form className="world-row" onSubmit={submitForm(() => {
      void mutation.run(async () => {
        await save(path, { id: crypto.randomUUID(), name: name.trim(), segments });
        setName("");
        refresh();
      });
    })}>
      <Label label={t("world.field.name")}><input required maxLength={120} value={name}
        onChange={event => setName(event.target.value)} /></Label>
      <NumberField label={t("clock.segments")} min={2} max={24} value={segments} change={setSegments} />
      <button disabled={mutation.busy || !name.trim()}>{t("clock.create")}</button>
    </form>
    <History path={base} revision={revision} />
  </section>;
}
