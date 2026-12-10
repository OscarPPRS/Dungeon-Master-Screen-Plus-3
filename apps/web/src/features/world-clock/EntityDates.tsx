import { DATED_EVENT_KINDS, ageOn, dayOrdinal, formatCalendarDate, type CalendarMonth, type DatedEvent } from "@dmsp/shared";
import { Button, IconButton } from "../../core/ui/index.js";
import { t } from "../../core/i18n.js";
import { freshRecord } from "../map/requests.js";
import { useRequest } from "../world/requests.js";
import { worldClockPath } from "./History.js";
import { Label, NumberField } from "./CalendarPanel.js";

type CalendarState = { months: CalendarMonth[] | null; date: DatedEvent["date"] | null };

export const useCalendar = (campaignId: string, revision = 0) =>
  useRequest<CalendarState>(worldClockPath(campaignId) + "/calendar", revision);

/** Editor for an entity's dated events (birth, founding, deadline…) on the campaign calendar. */
export function DatesField({ campaignId, value, onChange }: {
  campaignId: string; value: DatedEvent[]; onChange: (value: DatedEvent[]) => void;
}) {
  const calendar = useCalendar(campaignId);
  const months = calendar?.data?.months;
  const edit = (index: number, patch: Partial<DatedEvent>) =>
    onChange(value.map((row, position) => position === index ? { ...row, ...patch } : row));
  return <fieldset className="world-full world-stack world-dates-edit">
    <legend>{t("world.field.dates")}</legend>
    {calendar?.data && !months && <p className="world-muted">{t("dates.needCalendar")}</p>}
    {months && value.map((row, index) => {
      const name = row.label || t(`dates.kind.${row.kind}`);
      return <div className="world-row" key={row.id}>
        <Label label={t("dates.kind")}><select value={row.kind}
          onChange={event => edit(index, { kind: event.target.value as DatedEvent["kind"] })}>
          {DATED_EVENT_KINDS.map(kind => <option key={kind} value={kind}>{t(`dates.kind.${kind}`)}</option>)}
        </select></Label>
        <Label label={t("dates.label")}><input maxLength={120} value={row.label}
          onChange={event => edit(index, { label: event.target.value })} /></Label>
        <NumberField label={t("clock.year")} max={999999} value={row.date.year}
          change={year => edit(index, { date: { ...row.date, year } })} />
        <Label label={t("clock.month")}><select value={row.date.month} onChange={event => {
          const month = Number(event.target.value);
          edit(index, { date: { ...row.date, month, day: Math.min(row.date.day, months[month - 1]?.days ?? 1) } });
        }}>
          {months.map((month, position) => <option key={position} value={position + 1}>{month.name}</option>)}
        </select></Label>
        <NumberField label={t("clock.day")} max={months[row.date.month - 1]?.days ?? 1} value={row.date.day}
          change={day => edit(index, { date: { ...row.date, day } })} />
        <IconButton icon="delete" label={t("world.remove") + " · " + name}
          onClick={() => onChange(value.filter((_, position) => position !== index))} />
      </div>;
    })}
    {months && <Button icon="plus" disabled={value.length >= 50} onClick={() => onChange([...value, {
      id: freshRecord().id, kind: value.length ? "custom" : "birth", label: "",
      date: calendar?.data?.date ?? { year: 1, month: 1, day: 1 },
    }])}>{t("dates.add")}</Button>}
  </fieldset>;
}

/** Read-only list of an entity's dated events, with the NPC's age when a birth date is known. */
export function EntityDatesPanel({ campaignId, dates, npc }: { campaignId: string; dates: DatedEvent[]; npc?: boolean }) {
  const calendar = useCalendar(campaignId);
  const months = calendar?.data?.months;
  const today = calendar?.data?.date;
  if (!months) return null;
  const now = today ? dayOrdinal(months, today) : null;
  const birth = dates.find(row => row.kind === "birth");
  const death = dates.find(row => row.kind === "death");
  const deathPassed = death && now !== null && (dayOrdinal(months, death.date) ?? Infinity) <= now;
  const age = npc && birth && today ? ageOn(months, birth.date, deathPassed ? death.date : today) : null;
  return <section className="world-panel world-stack">
    <h3>{t("world.field.dates")}</h3>
    {age !== null && <p><strong>{t("dates.age")}</strong> {age}</p>}
    <ul className="world-dates">{[...dates].sort((a, b) => (dayOrdinal(months, a.date) ?? 0) - (dayOrdinal(months, b.date) ?? 0))
      .map(row => {
        const at = dayOrdinal(months, row.date);
        return <li key={row.id} className={at !== null && now !== null && at <= now ? "world-muted" : undefined}>
          <strong>{t(`dates.kind.${row.kind}`)}</strong>{row.label && " — " + row.label}
          {" · "}{at === null ? t("dates.invalid") : formatCalendarDate(months, row.date)}
        </li>;
      })}</ul>
  </section>;
}
