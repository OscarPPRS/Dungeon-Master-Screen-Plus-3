import { expect, it } from "vitest";
import { addCombatant, adjustHp, applyHp, combatSummary, concentrationDc, nextTurn, referenceHp, removeCombatant, type Combatant, type Encounter } from "./model.js";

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

it("uses explicit tie order, skips defeated monsters and makes lair turns lose ties", () => {
  const started = nextTurn(encounter([
    { ...row("first", 20), order: 2 },
    { ...row("second", 20), order: 1 },
    { ...row("lair", 20), order: 0, hp: 0, kind: "lair" },
    { ...row("defeated", 19), hp: 0 },
    { ...row("dying", 18), hp: 0, kind: "pc" },
  ]));
  expect(started.activeId).toBe("second");
  const first = nextTurn(started);
  expect(first.activeId).toBe("first");
  const lair = nextTurn(first);
  expect(lair.activeId).toBe("lair");
  expect(nextTurn(lair).activeId).toBe("dying");
});

it("expires cross-combatant conditions at their exact turn boundaries", () => {
  const effect = (at: "start" | "end") => ({
    id: at, name: "Blinded", turns: null, expiresOn: { combatantId: "source", at, round: 2 },
  });
  const state = nextTurn(encounter([row("source", 15), { ...row("target", 10), conditions: [effect("start"), effect("end")] }]));
  const target = nextTurn(state);
  expect(target.combatants[1]!.conditions).toHaveLength(2);
  const wrapped = nextTurn(target);
  expect(wrapped.combatants[1]!.conditions).toEqual([effect("end")]);
  expect(nextTurn(wrapped).combatants[1]!.conditions).toEqual([]);
});

it("applies group damage, absorbs temporary HP, and calculates concentration and XP", () => {
  const initial = encounter([
    { ...row("first", 20), kind: "monster", xp: 50 },
    { ...row("second", 18), kind: "monster", xp: 200 },
    { ...row("pc", 15), kind: "pc", hp: 30, maxHp: 30, tempHp: 3, concentration: { spell: "Bless" } },
    { ...row("other", 12), kind: "pc" },
  ]);
  const damaged = applyHp(initial, ["first", "second", "pc"], -23);
  expect(damaged.combatants.map(item => item.hp)).toEqual([0, 0, 10, 3]);
  expect(damaged.combatants[2]).toMatchObject({ concentration: { dc: 11 }, tempHp: 0 });
  expect(concentrationDc(7)).toBe(10);
  expect(combatSummary(damaged)).toMatchObject({ xp: 250, perPc: 125 });
});
