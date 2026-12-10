import { z } from "zod";

/**
 * Pure helpers for the structured campaign calendar (V1 living world).
 * Stored dates are `year/month/day[/minute]` (1-based month and day); months come from the campaign calendar.
 */
export type CalendarMonth = { name: string; days: number };
export const CalendarDate = z.object({
  year: z.number().int().min(1).max(999999),
  month: z.number().int().min(1).max(60),
  day: z.number().int().min(1).max(1000),
});
export type CalendarDate = z.infer<typeof CalendarDate>;

/** Dated events attached to NPCs, factions, locations and threats (birth, founding, deadline…). */
export const DATED_EVENT_KINDS = ["birth", "death", "founding", "deadline", "custom"] as const;
export const DatedEvent = z.object({
  id: z.string().uuid(),
  kind: z.enum(DATED_EVENT_KINDS),
  label: z.string().max(120).default(""),
  date: CalendarDate,
});
export type DatedEvent = z.infer<typeof DatedEvent>;

export function parseWorldDate(value: string | null | undefined): CalendarDate | null {
  const parts = value?.match(/^(\d+)\/(\d+)\/(\d+)(?:\/\d{1,4})?$/);
  if (!parts) return null;
  const date = CalendarDate.safeParse({ year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) });
  return date.success ? date.data : null;
}

/** Days since the start of year 1, or null when the date does not fit the calendar. */
export function dayOrdinal(months: readonly CalendarMonth[], date: CalendarDate): number | null {
  const month = months[date.month - 1];
  if (!month || date.day > month.days) return null;
  const yearLength = months.reduce((sum, item) => sum + item.days, 0);
  const offset = months.slice(0, date.month - 1).reduce((sum, item) => sum + item.days, 0);
  return (date.year - 1) * yearLength + offset + date.day - 1;
}

/**
 * Items whose date lies in (before, after]: reached or passed by this advance, each exactly once.
 * Moving backwards (or not at all) crosses nothing. Sorted by date.
 */
export function crossedDates<T extends { date: CalendarDate }>(
  months: readonly CalendarMonth[], before: CalendarDate, after: CalendarDate, items: readonly T[],
): T[] {
  const from = dayOrdinal(months, before);
  const to = dayOrdinal(months, after);
  if (from === null || to === null || to <= from) return [];
  return items
    .map(item => ({ item, at: dayOrdinal(months, item.date) }))
    .filter((row): row is { item: T; at: number } => row.at !== null && row.at > from && row.at <= to)
    .sort((a, b) => a.at - b.at)
    .map(row => row.item);
}

/** Whole years between a birth date and `today`; null when today is earlier or a date is invalid. */
export function ageOn(months: readonly CalendarMonth[], birth: CalendarDate, today: CalendarDate): number | null {
  if (dayOrdinal(months, birth) === null || dayOrdinal(months, today) === null) return null;
  const beforeBirthday = today.month < birth.month || (today.month === birth.month && today.day < birth.day);
  const age = today.year - birth.year - (beforeBirthday ? 1 : 0);
  return age < 0 ? null : age;
}

export function formatCalendarDate(months: readonly CalendarMonth[], date: CalendarDate) {
  return [date.day, months[date.month - 1]?.name ?? date.month, date.year].join(" ");
}
