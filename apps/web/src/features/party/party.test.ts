import { expect, it } from "vitest";
import { evaluatePassiveCheck, signed, sortParty } from "./party.js";

const pc = (name: string, perception?: number) => ({ name, data: { passives: perception === undefined ? {} : { perception } } });

it("sorts the party by name or by passive Perception, highest first and missing scores last", () => {
  const party = [pc("Doran", 12), pc("Arwen"), pc("Iria", 15), pc("Bram", 12)];
  expect(sortParty(party, "name").map(row => row.name)).toEqual(["Arwen", "Bram", "Doran", "Iria"]);
  expect(sortParty(party, "perception").map(row => row.name)).toEqual(["Iria", "Bram", "Doran", "Arwen"]);
  expect(party.map(row => row.name)).toEqual(["Doran", "Arwen", "Iria", "Bram"]);
});

it("signs save bonuses", () => {
  expect([signed(3), signed(0), signed(-1)]).toEqual(["+3", "+0", "−1"]);
});

it("evaluates passive scores against a secret target DC", () => {
  expect(evaluatePassiveCheck(15, 15)).toBe("pass");
  expect(evaluatePassiveCheck(17, 15)).toBe("pass");
  expect(evaluatePassiveCheck(14, 15)).toBe("fail");
  expect(evaluatePassiveCheck(undefined, 15)).toBe("unknown");
  expect(evaluatePassiveCheck(15, Number.NaN)).toBe("unknown");
});
