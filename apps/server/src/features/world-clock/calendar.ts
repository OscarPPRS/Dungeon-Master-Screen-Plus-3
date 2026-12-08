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
  const parts = value?.match(/^(\d+)\/(\d+)\/(\d+)$/);
  const date = WorldDate.safeParse(parts && { year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) });
  if (!date.success) invalid("Set a valid world date before advancing time");
  validateDate(months, date.data);
  return date.data;
}

export function encodeDate({ year, month, day }: WorldDate) {
  return [year, month, day].join("/");
}

export function dateLabel(months: Months | null, value: string | null) {
  if (!months) return value;
  const date = readDate(value, months);
  return [date.day, validateDate(months, date).name, date.year].join(" ");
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
