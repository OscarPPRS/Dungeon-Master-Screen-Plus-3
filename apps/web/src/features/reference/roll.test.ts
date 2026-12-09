import { describe, expect, it } from "vitest";
import { criticalDamage, rollExpression } from "./dice/roll.js";

describe("rollExpression", () => {
  it("rolls dice with modifiers", () => {
    expect(rollExpression("2d6+3", () => 0.5)).toEqual({ total: 11, detail: "[4, 4] + 3" });
    expect(rollExpression("1d20 - 1", () => 0)).toEqual({ total: 0, detail: "[1] - 1", natural: 1 });
  });
  it("tracks the natural attack roll and doubles dice only", () => {
    expect(rollExpression("d20+4", () => 0.99)?.natural).toBe(20);
    expect(rollExpression("2d20", () => 0.99)?.natural).toBeUndefined();
    expect(criticalDamage("d6 + 2d8 - 3")).toBe("2d6 + 4d8 - 3");
  });
  it("rejects unsupported expressions", () => {
    expect(rollExpression("1d20+STR")).toBeNull();
  });
});
