import { expect, it } from "vitest";
import { addCombatant, addCombatants, combatantTemplate, creatureCombatants, creatureTemplate, numberedNames, pcCombatant,
  rollDice, rollMissingPcInitiative, isDefeated, addCondition, adjustHp, applyHp, combatSummary, concentrationDc, nextTurn, referenceHp, referenceStats, removeCombatant, rollInitiative, setHp, type Combatant, type Encounter } from "./model.js";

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
  expect(combatSummary(damaged, 4)).toMatchObject({ xp: 250, perPc: 62 });
  expect(combatSummary(damaged, 0)).toMatchObject({ xp: 250, perPc: undefined });
});

const prone = { id: "prone", name: "Prone", kind: "prone", turns: null };
const names = (state: Encounter, id: string) => state.combatants.find(item => item.id === id)!.conditions.map(item => item.id);

it("keeps a 1-round condition on the active creature until the start of its next turn (audit bug 3)", () => {
  let state = nextTurn(encounter([row("a", 14), row("b", 10), row("z", 5)]));
  expect(state.activeId).toBe("a");
  state = { ...state, combatants: state.combatants.map(item => item.id === "a" ? addCondition(item, state, prone, "round") : item) };
  state = nextTurn(state);
  expect(names(state, "a")).toEqual(["prone"]);
  state = nextTurn(state);
  expect(names(state, "a")).toEqual(["prone"]);
  state = nextTurn(state);
  expect(state).toMatchObject({ round: 2, activeId: "a" });
  expect(names(state, "a")).toEqual([]);
});

it("ends a source-turn condition after the source's next turn and keeps manual ones", () => {
  let state = nextTurn(encounter([row("caster", 14), row("target", 10)]));
  state = { ...state, combatants: state.combatants.map(item => item.id === "target"
    ? addCondition(addCondition(item, state, prone, "source"), state, { ...prone, id: "held" }, "manual") : item) };
  state = nextTurn(nextTurn(state));
  expect(state).toMatchObject({ round: 2, activeId: "caster" });
  expect(names(state, "target")).toEqual(["prone", "held"]);
  state = nextTurn(state);
  expect(names(state, "target")).toEqual(["held"]);
});

it("times conditions set before combat from the creature's first turn", () => {
  const before = encounter([row("a", 14), row("b", 10)]);
  const ready = { ...before, combatants: before.combatants.map(item => item.id === "b"
    ? addCondition(addCondition(item, before, prone, "round"), before, { ...prone, id: "end" }, "source") : item) };
  let state = nextTurn(nextTurn(ready));
  expect(state.activeId).toBe("b");
  expect(names(state, "b")).toEqual(["prone", "end"]);
  state = nextTurn(state);
  expect(names(state, "b")).toEqual(["prone"]);
  state = nextTurn(state);
  expect(state).toMatchObject({ round: 2, activeId: "b" });
  expect(names(state, "b")).toEqual([]);
});

it("resets legendary actions and reactions at the creature's own turn", () => {
  let state = nextTurn(encounter([
    { ...row("dragon", 20), kind: "monster", legendary: { max: 3, used: 0 } },
    { ...row("pc", 10), kind: "pc" },
  ]));
  state = { ...state, combatants: state.combatants.map(item => ({ ...item, reactionUsed: true,
    ...(item.legendary && { legendary: { max: 3, used: 2 } }) })) };
  state = nextTurn(state);
  expect(state.combatants[0]).toMatchObject({ reactionUsed: true, legendary: { used: 2 } });
  expect(state.combatants[1]).toMatchObject({ reactionUsed: false });
  state = nextTurn(state);
  expect(state.combatants[0]).toMatchObject({ reactionUsed: false, legendary: { used: 0 } });
});

it("marks monsters at 0 HP defeated, keeps PCs dying, and restores both when healed", () => {
  const goblin = adjustHp({ ...row("goblin", 10), kind: "monster" }, -10);
  expect(goblin).toMatchObject({ hp: 0, defeated: true });
  expect(adjustHp(goblin, 4)).toMatchObject({ hp: 4, defeated: false });
  const pc = adjustHp({ ...row("pc", 10), kind: "pc", deathSaves: { successes: 1, failures: 2 } }, -10);
  expect(pc.defeated).toBeUndefined();
  expect(setHp(pc, 3)).toMatchObject({ hp: 3, deathSaves: { successes: 0, failures: 0 } });
  expect(setHp({ ...row("boss", 1), kind: "monster", concentration: { spell: "Hold" } }, 0))
    .toMatchObject({ hp: 0, defeated: true, concentration: undefined });
  const dead = { ...row("pc", 3), kind: "pc" as const, hp: 0, deathSaves: { successes: 0, failures: 3 } };
  expect(nextTurn(encounter([row("a", 5), dead])).combatants).toHaveLength(2);
  expect(nextTurn(nextTurn(encounter([row("a", 5), dead]))).activeId).toBe("a");
});

it("reads AC, DEX, XP and legendary actions from a stat block and rolls d20 + DEX", () => {
  expect(referenceStats({ ac: [{ ac: 17, from: ["chain shirt"] }], dex: 14, cr: "1", legendaryActions: 2 }))
    .toEqual({ ac: 17, dexMod: 2, xp: 200, legendary: { max: 2, used: 0 } });
  expect(referenceStats({ ac: [15], dex: 8, cr: { cr: "1/4" }, legendary: [{ name: "Tail" }] }))
    .toEqual({ ac: 15, dexMod: -1, xp: 50, legendary: { max: 3, used: 0 } });
  expect(rollInitiative(2, () => 0)).toBe(3);
  expect(rollInitiative(2, () => 0.999)).toBe(22);
});

const named = (...names: string[]) => names.map(name => ({ name }));

it("numbers new copies after the ones already in the roster", () => {
  expect(numberedNames([], "Goblin", 1)).toEqual(["Goblin"]);
  expect(numberedNames([], "Goblin", 3)).toEqual(["Goblin 1", "Goblin 2", "Goblin 3"]);
  expect(numberedNames(named("Goblin 1", "Goblin 4", "Goblin boss", "Hobgoblin 7"), "Goblin", 2)).toEqual(["Goblin 5", "Goblin 6"]);
  expect(numberedNames(named("goblin"), "Goblin", 1)).toEqual(["Goblin 2"]);
  expect(numberedNames(named("Orc (war) 2"), "Orc (war)", 1)).toEqual(["Orc (war) 3"]);
  expect(numberedNames([], "x".repeat(130), 2).map(name => name.length)).toEqual([120, 120]);
});

it("rolls plain dice formulas and rejects anything else", () => {
  expect(rollDice("2d6 + 4", () => 0)).toBe(6);
  expect(rollDice("3d8-1", () => 0.999)).toBe(23);
  expect(rollDice("d20", () => 0.5)).toBe(11);
  expect(rollDice("2d6 × 2")).toBeUndefined();
});

it("adds a quantity of book creatures with average or rolled HP, stats and individual initiative", () => {
  const raw = { hp: { average: 7, formula: "2d6" }, ac: [{ ac: 15, from: ["leather armor"] }], dex: 14, cr: "1/4" };
  const template = creatureTemplate("Goblin", raw, { ref: "creature/goblin|mm" });
  let id = 0;
  const rolls = [0, 0.5, 0.95];
  const existing = [{ ...row("Goblin 2", 5), name: "Goblin 2" }];
  const rows = creatureCombatants(template, existing, 3, { newId: () => "g" + id++, roll: () => rolls.shift() ?? 0 });
  expect(rows.map(entry => [entry.name, entry.initiative])).toEqual([["Goblin 3", 3], ["Goblin 4", 13], ["Goblin 5", 22]]);
  expect(rows[0]).toEqual({ id: "g0", name: "Goblin 3", kind: "monster", initiative: 3, hp: 7, maxHp: 7, ac: 15, dexMod: 2, xp: 50,
    ref: "creature/goblin|mm", conditions: [] });
  const rolled = creatureCombatants(template, [], 2, { newId: () => "r", roll: () => 0, rollHp: true });
  expect(rolled.map(entry => entry.maxHp)).toEqual([2, 2]);
  const full = encounter(Array.from({ length: 98 }, (_, index) => row("row" + index, 1)));
  expect(creatureCombatants(template, full.combatants, 5, { newId: () => "x" })).toHaveLength(2);
  expect(addCombatants(full, rows).combatants).toHaveLength(100);
  const [unknown] = creatureCombatants(creatureTemplate("Shade", { cr: "1" }), [], 1, { newId: () => "s", roll: () => 0 });
  expect(unknown).toMatchObject({ name: "Shade", hp: 0, maxHp: 0, defeated: false, xp: 200 });
  expect(isDefeated(unknown!)).toBe(false);
});

it("copies a roster monster as a template for one more of the same", () => {
  const boss = { ...row("Bugbear 2", 4), name: "Bugbear 2", maxHp: 27, hp: 3, ac: 16, dexMod: 2, xp: 200, entityId: "e1",
    legendary: { max: 3, used: 2 } };
  const [next] = creatureCombatants(combatantTemplate(boss), [boss], 1, { newId: () => "n", roll: () => 0 });
  expect(next).toMatchObject({ name: "Bugbear 3", hp: 27, maxHp: 27, ac: 16, xp: 200, entityId: "e1", legendary: { max: 3, used: 0 } });
  expect(next).not.toHaveProperty("ref");
});

it("carries the PC combat sheet into combat and rolls only missing PC initiatives", () => {
  const data = { maxHp: 31, ac: 16, initiativeBonus: 3, speed: " 30 ft. ", spellSaveDc: 14, saves: { wis: 5, con: 2 },
    combatNotes: "Resists fire", passives: { perception: 15, insight: 12 }, player: "", race: "", className: "", level: 5,
    background: "", skills: [], languages: [], goals: "", active: true };
  const pc = pcCombatant({ id: "pc1", name: " Nara ", data });
  expect(pc).toEqual({ id: "pc1", name: "Nara", kind: "pc", initiative: 0, hp: 31, maxHp: 31, ac: 16, conditions: [],
    sheet: { initiativeBonus: 3, speed: "30 ft.", passivePerception: 15, spellSaveDc: 14, saves: { wis: 5, con: 2 }, notes: "Resists fire" } });
  const bare = pcCombatant({ id: "pc2", name: "Ivo", data: { ...data, maxHp: undefined, initiativeBonus: undefined, speed: "",
    spellSaveDc: undefined, saves: {}, combatNotes: undefined, passives: {} } });
  expect(bare).toEqual({ id: "pc2", name: "Ivo", kind: "pc", initiative: 0, hp: 0, maxHp: 0, ac: 16, conditions: [] });
  const state = encounter([pc, { ...bare, initiative: 17 }, row("foe", 0)]);
  const rolled = rollMissingPcInitiative(state, () => 0.5);
  expect(rolled.combatants.map(entry => entry.initiative)).toEqual([14, 17, 0]);
  expect(rollMissingPcInitiative(rolled)).toBe(rolled);
});
