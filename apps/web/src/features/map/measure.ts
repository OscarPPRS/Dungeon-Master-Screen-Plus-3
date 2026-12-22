import type { CampaignMap } from "@dmsp/shared";

export type Point = { x: number; y: number };
export type Pace = "slow" | "normal" | "fast";
export const paces: Pace[] = ["slow", "normal", "fast"];

/** 2014 travel pace per hour of marching, in each unit (metric follows the translated books: 1 mile = 1.5 km). */
const perHour: Record<CampaignMap["scaleUnit"], Record<Pace, number>> = {
  mi: { slow: 2, normal: 3, fast: 4 },
  km: { slow: 3, normal: 4.5, fast: 6 },
};
const DAY = 8;
/** 2014 travel pace per 8-hour day. The fast pace is 30 miles a day, not 8 × 4. */
const perDay: Record<CampaignMap["scaleUnit"], Record<Pace, number>> = {
  mi: { slow: 18, normal: 24, fast: 30 },
  km: { slow: 27, normal: 36, fast: 45 },
};

/** Length of a route over the image, as a multiple of the image width. Points use 0–1 image coordinates. */
export function routeLength(points: readonly Point[], width: number, height: number) {
  return points.slice(1).reduce((sum, point, index) =>
    sum + Math.hypot(point.x - points[index]!.x, (point.y - points[index]!.y) * height / width), 0);
}

/** Marching time: under a day in hours, otherwise in days of 8 hours. */
export function travelTime(distance: number, unit: CampaignMap["scaleUnit"], pace: Pace) {
  const hours = distance / perHour[unit][pace];
  if (distance >= perDay[unit][pace]) return { amount: distance / perDay[unit][pace], unit: "day" as const };
  return { amount: Math.min(hours, DAY), unit: "hour" as const };
}
