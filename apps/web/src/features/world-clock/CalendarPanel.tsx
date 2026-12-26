import { useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { newUuid } from "@dmsp/shared";
import { Badge, Button, DragHandle, Icon, IconButton, Sortable, arrayMove, useConfirm } from "../../core/ui/index.js";
import { getLanguage, t } from "../../core/i18n.js";
import { MutationError, RequestStatus, useMutation } from "../world/controls.js";
import { save, useRequest } from "../world/requests.js";
import { History, worldClockPath } from "./History.js";
import { DatedEvents, useReachedToast, type ReachedDate } from "./DatedEvents.js";

type Month = { name: string; days: number };
type WorldDate = { year: number; month: number; day: number };
type Calendar = { version: number; currentDate: string | null; months: Month[] | null; date: WorldDate | null };
type CalendarAction =
  | { action: "configure"; months: Month[]; date: WorldDate }
  | { action: "free_date"; date: string }
  | { action: "set_date"; date: WorldDate }
  | { action: "advance"; days: number };

const firstDay = { year: 1, month: 1, day: 1 };

export function CalendarPanel({ campaignId, compact, table }: { campaignId: string; compact?: boolean; table?: boolean }) {
  const base = worldClockPath(campaignId);
  const path = base + "/calendar";
  const [revision, setRevision] = useState(0);
  const result = useRequest<Calendar>(path, revision);
  const mutation = useMutation();
  const refresh = () => setRevision(value => value + 1);
  const calendar = result?.data;
  const announce = useReachedToast();

  function submit(action: CalendarAction) {
    if (!calendar) return;
    void mutation.run(async () => {
      const saved = await save<{ reached?: ReachedDate[] }>(path, { ...action, version: calendar.version, language: getLanguage() });
      announce(saved.reached);
      refresh();
    });
  }

  return <details className={compact ? "world-calendar-compact is-menu" : "world-panel"}>
    <summary className={compact ? "ui-button ui-ghost" : undefined}>
      {compact && <Icon name="calendar" />}{calendar?.currentDate ?? t("clock.noDate")}
    </summary>
    <div className={compact ? "world-stack world-calendar-popover" : "world-stack"}>
      {calendar?.months && <div className="world-row">
        {[1, 7].map(days => <Button key={days} disabled={mutation.busy}
          aria-label={t("clock.advance") + " " + days + " " + t("clock.days")}
          onClick={() => submit({ action: "advance", days })}>+{days}</Button>)}
      </div>}
      <RequestStatus result={result} />
      <MutationError error={mutation.error} reload={refresh} />
      {calendar && <CalendarForms key={calendar.version + ":" + revision} calendar={calendar} busy={mutation.busy} submit={submit} />}
      {calendar?.months && <DatedEvents campaignId={campaignId} revision={revision} table={table} />}
      <History path={base} revision={revision} onUndo={refresh} />
    </div>
  </details>;
}

function CalendarForms({ calendar, busy, submit }: {
  calendar: Calendar; busy: boolean; submit: (action: CalendarAction) => void;
}) {
  const [dialog, confirm] = useConfirm();
  const [configure, setConfigure] = useState(false);
  const [freeDate, setFreeDate] = useState(calendar.currentDate ?? "");
  const [days, setDays] = useState(1);
  const [date, setDate] = useState(calendar.date ?? firstDay);

  if (configure) return <CalendarSetup initialMonths={calendar.months} initialDate={date} busy={busy}
    cancel={() => setConfigure(false)} saveCalendar={(months, date) => submit({ action: "configure", months, date })} />;

  return <>
    {dialog}
    {calendar.months ? <>
      <form className="world-row" onSubmit={submitForm(() => submit({ action: "advance", days }))}>
        <NumberField label={t("clock.days")} value={days} change={setDays} max={1000000} />
        <Button type="submit" variant="primary" disabled={busy}>{t("clock.advance")}</Button>
      </form>
      <form className="world-row" onSubmit={submitForm(() => submit({ action: "set_date", date }))}>
        <DateFields months={calendar.months} date={date} change={setDate} />
        <Button type="submit" variant="primary" disabled={busy}>{t("clock.setDate")}</Button>
      </form>
    </> : <form className="world-row" onSubmit={submitForm(() => submit({ action: "free_date", date: freeDate }))}>
      <Label label={t("clock.freeDate")}><input maxLength={240} value={freeDate}
        onChange={event => setFreeDate(event.target.value)} /></Label>
      <Button type="submit" variant="primary" disabled={busy}>{t("clock.setDate")}</Button>
    </form>}
    <div className="world-row">
      <Button disabled={busy} onClick={() => setConfigure(true)}>
        {t(calendar.months ? "clock.editCalendar" : "clock.useCalendar")}
      </Button>
      {calendar.months && <Button disabled={busy} onClick={async () => {
        if (await confirm({ title: t("clock.switchFree"), tone: "danger" })) submit({ action: "free_date", date: calendar.currentDate ?? "" });
      }}>{t("clock.useFree")}</Button>}
    </div>
  </>;
}

function CalendarSetup({ initialMonths, initialDate, busy, cancel, saveCalendar }: {
  initialMonths: Month[] | null; initialDate: WorldDate; busy: boolean;
  cancel: () => void; saveCalendar: (months: Month[], date: WorldDate) => void;
}) {
  const [months, setMonths] = useState(() => (initialMonths ?? [{ name: "", days: 30 }])
    .map(month => ({ ...month, key: newUuid() })));
  const [date, setDate] = useState(initialDate);
  function editMonth(index: number, patch: Partial<Month>) {
    setMonths(months.map((month, position) => position === index ? { ...month, ...patch } : month));
  }
  return <form className="world-stack" onSubmit={submitForm(() => saveCalendar(months.map(({ name, days }) => ({ name, days })), date))}>
    <div className="world-grid-rows" style={{ "--grid-cols": "minmax(0, 2fr) minmax(5rem, 1fr)" } as CSSProperties}>
    <div className="world-grid-edit world-grid-head" aria-hidden="true">
      <span /><span>{t("clock.monthName")}</span><span>{t("clock.monthDays")}</span><span />
    </div>
    <Sortable items={months} getKey={month => month.key} getLabel={month => month.name || t("clock.month")}
      disabled={busy} onReorder={(from, to) => {
        const selected = months[date.month - 1];
        const next = arrayMove(months, from, to);
        setMonths(next);
        if (selected) setDate({ ...date, month: next.indexOf(selected) + 1 });
      }}
      renderItem={(month, { index, handle }) => <div className="world-grid-edit">
      <DragHandle {...handle} />
      <Label label={t("clock.monthName")}><input required maxLength={80} value={month.name}
        onChange={event => editMonth(index, { name: event.target.value })} /></Label>
      <NumberField label={t("clock.monthDays")} max={1000} value={month.days} change={days => editMonth(index, { days })} />
      <IconButton icon="delete" label={t("world.remove") + (month.name ? " " + month.name : "")}
        disabled={busy || months.length === 1} onClick={() => {
        const next = months.filter((_, position) => position !== index);
        const selected = Math.min(next.length, date.month - Number(index + 1 < date.month));
        setMonths(next);
        setDate({ ...date, month: selected, day: Math.min(date.day, next[selected - 1]!.days || 1) });
      }} />
    </div>} />
    </div>
    <Button icon="plus" disabled={busy || months.length >= 60} onClick={() => setMonths([...months, { name: "", days: 30, key: newUuid() }])}>
      {t("clock.addMonth")}
    </Button>
    <div className="world-row">
      <DateFields months={months} date={date} change={setDate} />
      <Button type="submit" variant="primary" disabled={busy}>{t("world.save")}</Button>
      <Button disabled={busy} onClick={cancel}>{t("world.cancel")}</Button>
    </div>
  </form>;
}

function DateFields({ months, date, change }: { months: Month[]; date: WorldDate; change: (date: WorldDate) => void }) {
  return <>
    <NumberField label={t("clock.year")} max={999999} value={date.year} change={year => change({ ...date, year })} />
    <Label label={t("clock.month")}><select value={date.month} onChange={event => {
      const month = Number(event.target.value);
      change({ ...date, month, day: Math.min(date.day || 1, months[month - 1]!.days || 1) });
    }}>
      {months.map((month, index) => <option value={index + 1} key={index}>{month.name || index + 1}</option>)}
    </select></Label>
    <NumberField label={t("clock.day")} max={months[date.month - 1]?.days || 1}
      value={date.day} change={day => change({ ...date, day })} />
  </>;
}

export function Label({ label, children }: { label: string; children: ReactNode }) {
  return <label className="world-field"><span className="world-field-label">{label}</span>{children}</label>;
}

export function NumberField({ label, value, change, min = 1, max }: {
  label: string; value: number; change: (value: number) => void; min?: number; max: number;
}) {
  return <Label label={label}><input type="number" required min={min} max={max} value={value || ""}
    onChange={event => change(Number(event.target.value))} /></Label>;
}

export function submitForm(action: () => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    action();
  };
}
