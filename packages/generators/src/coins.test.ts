import { expect, it } from "vitest";
import { formatCoins } from "./world.js";

it("formats compact prices and omits empty denominations", () => {
  expect(formatCoins(150)).toBe("1 gp 5 sp");
  expect(formatCoins(150, "es")).toBe("1 po 5 pp");
  expect(formatCoins(203)).toBe("2 gp 3 cp");
  expect(formatCoins(0, "es")).toBe("0 pc");
});
