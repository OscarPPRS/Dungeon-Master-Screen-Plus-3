import { expect, it } from "vitest";
import { addCombatant, adjustHp, nextTurn, referenceHp, removeCombatant, type Combatant, type Encounter } from "./model.js";

function row(id: string, initiative: number): Combatant {
  return { id, name: id, initiative, hp: 3, maxHp: 5, conditions: [] };
}

function encounter(combatants: Combatant[]): Encounter {
  return {
    id: "test", campaignId: "test", name: "test", version: 0, createdAt: "", updatedAt: "", deletedAt: null,
    round: 0, activeId: null, acted: [], finished: false, combatants,
  };
}

it("keeps tie order and prevents double turns after initiative changes", () => {
  const started = nextTurn(encounter([row("first", 12), row("second", 12), row("third", 3)]));
  expect(started).toMatchObject({ round: 1, activeId: "first" });
  const second = nextTurn(started);
  expect(second).toMatchObject({ round: 1, activeId: "second", acted: ["first"] });
  const reordered = { ...second, combatants: [row("first", 25), row("second", 2), row("third", 8)] };
  const third = nextTurn(reordered);
  expect(third).toMatchObject({ round: 1, activeId: "third", acted: ["first", "second"] });
  expect(nextTurn(third)).toMatchObject({ round: 2, activeId: "first", acted: [] });
});

it("expires conditions only at their owner's turn end and preserves indefinite conditions", () => {
  const scout = row("scout", 1);
  scout.conditions = [
    { id: "a", name: "Prone", turns: null },
    { id: "b", name: "Blinded", turns: 2 },
    { id: "c", name: "Restrained", turns: 1 },
  ];
  const started = nextTurn(encounter([row("guard", 2), scout]));
  const second = nextTurn(started);
  expect(second.combatants[1]?.conditions).toEqual(scout.conditions);
  const wrapped = nextTurn(second);
  expect(wrapped.combatants[1]?.conditions).toEqual([scout.conditions[0], { ...scout.conditions[1], turns: 1 }]);
  expect(nextTurn(nextTurn(wrapped)).combatants[1]?.conditions).toEqual([scout.conditions[0]]);
});

it("handles an active combatant leaving, an empty roster and a replacement", () => {
  const started = nextTurn(encounter([row("first", 5), row("second", 3)]));
  const remaining = removeCombatant(started, "first");
  expect(remaining).toMatchObject({ round: 1, activeId: "second", acted: [] });
  const empty = removeCombatant(remaining, "second");
  expect(nextTurn(empty)).toMatchObject({ round: 1, activeId: null, acted: [] });
  expect(addCombatant(empty, row("new", 1))).toMatchObject({ round: 1, activeId: "new", acted: [] });
});

it("clamps damage and healing and leaves special reference HP for manual input", () => {
  expect(adjustHp(row("scout", 10), -5).hp).toBe(0);
  expect(adjustHp(row("scout", 10), 5).hp).toBe(5);
  expect(referenceHp({ hp: { average: 8 } })).toBe(8);
  expect(referenceHp({ hp: { special: "Variable" } })).toBeUndefined();
});
