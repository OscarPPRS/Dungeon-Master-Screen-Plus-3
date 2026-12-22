import { expect, it } from "vitest";
import { routeLength, travelTime } from "./measure.js";

it("measures a route in image widths, correcting for the image's proportions", () => {
  expect(routeLength([{ x: 0, y: 0 }], 200, 100)).toBe(0);
  expect(routeLength([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], 200, 100)).toBe(1.5);
});

it("estimates 2014 travel time by pace", () => {
  expect(travelTime(6, "mi", "normal")).toEqual({ amount: 2, unit: "hour" });
  expect(travelTime(48, "mi", "normal")).toEqual({ amount: 2, unit: "day" });
  expect(travelTime(30, "mi", "fast")).toEqual({ amount: 1, unit: "day" });
  expect(travelTime(27, "km", "slow")).toEqual({ amount: 1, unit: "day" });
  // 17 miles at the slow pace would be 8.5 hours, but the daily limit is 18 miles.
  expect(travelTime(17, "mi", "slow")).toEqual({ amount: 8, unit: "hour" });
});
