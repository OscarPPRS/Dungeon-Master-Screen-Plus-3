import { z } from "zod";
import { invalid } from "../world/repository.js";

export const Months = z.array(z.object({
  name: z.string().trim().min(1).max(80),
  days: z.number().int().min(1).max(1000),
})).min(1).max(60).refine(
  months => new Set(months.map(month => month.name.toLowerCase())).size === months.length,
  "Month names must be distinct",
);
export type Months = z.infer<typeof Months>;

const maxYear = 999999;

export const WorldDate = z.object({
  year: z.number().int().min(1).max(maxYear),
  month: z.number().int().min(1).max(60),
  day: z.number().int().min(1).max(1000),
});
type WorldDate = z.infer<typeof WorldDate>;

export function validateDate(months: Months, date: WorldDate) {
  const month = months[date.month - 1];
  if (!month || date.day > month.days) invalid("Date is outside the configured calendar");
  return month;
}

export function readDate(value: string | null, months: Months): WorldDate {
  const parts = value?.match(/^(\d+)\/(\d+)\/(\d+)(?:\/(\d{1,4}))?$/);
  const date = WorldDate.safeParse(parts && { year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) });
  if (!date.success || minuteOfDay(value) >= 1440) invalid("Set a valid world date before advancing time");
  validateDate(months, date.data);
  return date.data;
}

export function encodeDate({ year, month, day }: WorldDate) {
  return [year, month, day].join("/");
}

function minuteOfDay(value: string | null) {
  return Number(value?.split("/")[3] ?? 0);
}

export function advanceTime(months: Months, value: string | null, minutes: number) {
  const total = minuteOfDay(value) + minutes;
  const date = advanceDate(months, readDate(value, months), Math.floor(total / 1440));
  const minute = total % 1440;
  return encodeDate(date) + (minute ? "/" + minute : "");
}

export function dateLabel(months: Months | null, value: string | null) {
  if (!months) return value;
  const date = readDate(value, months);
  const label = [date.day, validateDate(months, date).name, date.year].join(" ");
  const minute = minuteOfDay(value);
  if (!minute) return label;
  const pad = (part: number) => String(part).padStart(2, "0");
  return label + " · " + pad(Math.floor(minute / 60)) + ":" + pad(minute % 60);
}

export function advanceDate(months: Months, date: WorldDate, days: number): WorldDate {
  validateDate(months, date);
  const yearLength = months.reduce((sum, month) => sum + month.days, 0);
  const offset = months.slice(0, date.month - 1).reduce((sum, month) => sum + month.days, date.day - 1);
  let remaining = offset + days;
  const year = date.year + Math.floor(remaining / yearLength);
  if (year > maxYear) invalid("Advance would exceed the calendar year limit");
  remaining %= yearLength;
  for (const [index, month] of months.entries()) {
    if (remaining < month.days) return { year, month: index + 1, day: remaining + 1 };
    remaining -= month.days;
  }
  throw new Error("Invalid calendar");
}
