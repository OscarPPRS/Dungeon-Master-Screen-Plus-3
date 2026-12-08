import { describe, expect, it, vi } from "vitest";
import { rollWeighted } from "./index.js";

describe("rollWeighted", () => {
  const entries = [{ weight: 2, label: "A" }, { weight: 3, label: "B" }, { weight: 1, label: "C" }];

  it("maps each ticket to the expected entry, including both boundaries", () => {
    expect([1, 2, 3, 4, 5, 6].map(roll => rollWeighted(entries, () => roll).index))
      .toEqual([0, 0, 1, 1, 1, 2]);
    const draw = vi.fn(() => 3);
    expect(rollWeighted(entries, draw)).toEqual({ entry: entries[1], index: 1, roll: 3, totalWeight: 6, range: [3, 5] });
    expect(draw).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledWith(6);
  });

  it("rejects empty or unsafe weights before drawing and refuses invalid tickets", () => {
    const draw = vi.fn(() => 1);
    for (const weights of [[], [0], [1.5], [Infinity], [Number.MAX_SAFE_INTEGER, 1]]) {
      expect(() => rollWeighted(weights.map(weight => ({ weight })), draw)).toThrow(RangeError);
    }
    expect(draw).not.toHaveBeenCalled();
    for (const roll of [0, 7, 1.5, NaN]) expect(() => rollWeighted(entries, () => roll)).toThrow(RangeError);
  });
});
