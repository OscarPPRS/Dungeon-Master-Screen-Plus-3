import { describe, expect, it } from "vitest";
import { criticalDamage, isSingleD20Expression, rollExpression } from "./roll.js";

function seq(values: number[]) {
  let index = 0;
  return () => values[index++ % values.length]!;
}

describe("rollExpression advantage / disadvantage and keep", () => {
  it("rolls 2d20 with advantage and crosses out the lower die", () => {
    // 0.2 -> 5, 0.85 -> 18
    const result = rollExpression("1d20+5", seq([0.2, 0.85]), "advantage");
    expect(result).toEqual({
      total: 23,
      detail: "[18, ~~5~~] + 5",
      mode: "advantage",
      kept: 18,
      dropped: 5,
    });
  });

  it("rolls 2d20 with disadvantage and crosses out the higher die", () => {
    // 0.99 -> 20, 0.0 -> 1
    const result = rollExpression("d20-1", seq([0.99, 0.0]), "disadvantage");
    expect(result).toEqual({
      total: 0,
      detail: "[1, ~~20~~] - 1",
      natural: 1,
      mode: "disadvantage",
      kept: 1,
      dropped: 20,
    });
  });

  it("detects natural 20 on advantage when the kept die is 20", () => {
    const result = rollExpression("d20+3", seq([0.4, 0.99]), "advantage");
    expect(result?.natural).toBe(20);
    expect(result?.total).toBe(23);
  });

  it("ignores advantage/disadvantage on non-d20 expressions", () => {
    const result = rollExpression("2d6+2", seq([0.5, 0.5]), "advantage");
    expect(result).toEqual({ total: 10, detail: "[4, 4] + 2" });
  });

  it("supports keep highest / keep lowest expressions like 4d6kh3", () => {
    // rolls: 3, 6, 1, 5 -> keeps 3, 6, 5 (14), drops 1
    const result = rollExpression("4d6kh3", seq([0.4, 0.95, 0.0, 0.75]));
    expect(result).toEqual({ total: 14, detail: "[3, 6, ~~1~~, 5]" });
    const low = rollExpression("2d20kl1+2", seq([0.9, 0.1]));
    expect(low).toEqual({ total: 5, detail: "[~~19~~, 3] + 2" });
  });

  it("rejects invalid keep counts", () => {
    expect(rollExpression("2d6kh3")).toBeNull();
    expect(rollExpression("2d6kh0")).toBeNull();
  });

  it("identifies single d20 expressions and doubles dice on critical", () => {
    expect(isSingleD20Expression("1d20 + 5")).toBe(true);
    expect(isSingleD20Expression("d20")).toBe(true);
    expect(isSingleD20Expression("2d20")).toBe(false);
    expect(isSingleD20Expression("2d6+3")).toBe(false);
    expect(criticalDamage("1d8 + 1d6 + 4")).toBe("2d8 + 2d6 + 4");
  });
});
