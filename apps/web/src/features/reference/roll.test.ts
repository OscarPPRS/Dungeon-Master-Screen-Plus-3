import { describe, expect, it } from "vitest";
import { rollExpression } from "./BookView.js";

describe("rollExpression", () => {
  it("rolls dice with modifiers", () => {
    expect(rollExpression("2d6+3", () => 0.5)).toEqual({ total: 11, detail: "[4, 4] + 3" });
    expect(rollExpression("1d20 - 1", () => 0)).toEqual({ total: 0, detail: "[1] - 1" });
  });
  it("rejects unsupported expressions", () => {
    expect(rollExpression("1d20+STR")).toBeNull();
  });
});
