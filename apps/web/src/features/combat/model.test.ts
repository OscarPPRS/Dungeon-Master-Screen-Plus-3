import { expect, it } from "vitest";
import { needsInitiative, pendingSaves, resolveSave, concentrationEnded, addCombatant, addCombatants, combatantTemplate, combatSeconds, conditionExhaustionLevel, creatureCombatants, creatureTemplate, duplicateEncounter, exhaustionLevel, numberedNames, pcCombatant,
  rollDice, rollMissingPcInitiative, isDefeated, hpState, referenceResources, rollRecharge, enterCombat, holdBack, setExhaustion, setInitiative,
  reorderCombatants, rollMonsterInitiative, initiativeOrder, enemyXp, rosterSummary, startPrepared, type Resource, addCondition, adjustHp, applyHp, combatSummary, concentrationDc, nextTurn, referenceHp, referenceStats, removeCombatant, rollInitiative, setHp, type Combatant, type Encounter } from "./model.js";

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
  expect(damaged.combatants[2]).toMatchObject({ concentration: { checks: [11] }, tempHp: 0 });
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

// Fixed rolls: each call returns the next value (as Math.random would).
const rolls = (...values: number[]) => () => values.shift() ?? 0;
const d = (face: number, sides: number) => (face - 1) / sides + 0.0001;

it("marks bloodied at half HP, down for PCs at 0 and defeated for monsters", () => {
  expect(hpState({ ...row("orc", 1), hp: 8, maxHp: 15 })).toBe("healthy");
  expect(hpState({ ...row("orc", 1), hp: 7, maxHp: 15 })).toBe("bloodied");
  expect(hpState({ ...row("orc", 1), hp: 5, maxHp: 10 })).toBe("bloodied");
  expect(hpState(adjustHp({ ...row("orc", 1), kind: "monster" }, -10))).toBe("defeated");
  const pc: Combatant = { ...row("nara", 1), kind: "pc", hp: 0, maxHp: 20 };
  expect(hpState(pc)).toBe("down");
  expect(hpState({ ...pc, hp: 0, maxHp: 0 })).toBe("healthy");
  expect(hpState({ ...row("lair", 20), kind: "lair", hp: 0, maxHp: 0 })).toBe("healthy");
});

it("parses recharge, X/Day and spellcasting resources from a 5e.tools stat block", () => {
  const raw = {
    trait: [{ name: "Legendary Resistance (3/Day)" }, { name: "Amphibious" }],
    action: [{ name: "Multiattack" }, { name: "Acid Breath {@recharge 5}" }, { name: "Web {@recharge}" },
      { name: "Change Shape (Recharge 4–6)" }, { name: "Teleport (Recharges after a Short or Long Rest)" }],
    spellcasting: [
      { name: "Innate Spellcasting", will: ["{@spell detect magic}"],
        daily: { "1e": ["{@spell fireball|phb}", "{@spell fly}"], "3": ["{@spell darkness}", "{@spell fog cloud}"] } },
      { name: "Spellcasting", spells: { "0": { spells: ["{@spell light}"] }, "1": { slots: 4, spells: [] }, "3": { slots: 2, spells: [] } } },
    ],
  };
  expect(referenceResources(raw)).toEqual([
    { name: "Legendary Resistance", kind: "uses", max: 3, used: 0 },
    { name: "Acid Breath", kind: "recharge", max: 1, used: 0, recharge: 5 },
    { name: "Web", kind: "recharge", max: 1, used: 0, recharge: 6 },
    { name: "Change Shape", kind: "recharge", max: 1, used: 0, recharge: 4 },
    { name: "Teleport", kind: "uses", max: 1, used: 0 },
    { name: "darkness, fog cloud", kind: "uses", max: 3, used: 0 },
    { name: "fireball", kind: "uses", max: 1, used: 0 },
    { name: "fly", kind: "uses", max: 1, used: 0 },
    { name: "Spellcasting", kind: "slot", level: 1, max: 4, used: 0 },
    { name: "Spellcasting", kind: "slot", level: 3, max: 2, used: 0 },
  ]);
  expect(referenceResources(null)).toEqual([]);
  const [drake] = creatureCombatants(creatureTemplate("Drake", raw), [], 1, { newId: () => "drake", roll: () => 0 });
  expect(drake!.resources?.map(entry => entry.id)).toEqual(["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9"]);
  expect(combatantTemplate({ ...drake!, resources: [{ ...drake!.resources![0]!, used: 2 }] }).resources?.[0]).toMatchObject({ max: 3 });
});

it("rolls a spent recharge on tap and at the start of the creature's turn", () => {
  const breath: Resource = { id: "r0", name: "Breath", kind: "recharge", max: 1, used: 1, recharge: 5 };
  expect(rollRecharge(breath, () => d(4, 6))).toMatchObject({ used: 1, lastRoll: 4 });
  expect(rollRecharge(breath, () => d(5, 6))).toMatchObject({ used: 0, lastRoll: 5 });
  expect(rollRecharge({ ...breath, used: 0 }, () => d(1, 6))).toEqual({ ...breath, used: 0 });
  const dragon: Combatant = { ...row("dragon", 20), resources: [breath] };
  const started = nextTurn(encounter([dragon, row("orc", 5)]), () => d(6, 6));
  expect(started.combatants[0]!.resources![0]).toMatchObject({ used: 0, lastRoll: 6 });
  const failed = nextTurn(encounter([dragon, row("orc", 5)]), () => d(2, 6));
  expect(failed.combatants[0]!.resources![0]).toMatchObject({ used: 1, lastRoll: 2 });
  // Only the creature whose turn starts rolls.
  const orcTurn = nextTurn({ ...started, combatants: [{ ...dragon }, row("orc", 5)] }, () => d(6, 6));
  expect(orcTurn.activeId).toBe("orc");
  expect(orcTurn.combatants[0]!.resources![0]).toMatchObject({ used: 1 });
});

it("keeps waiting reinforcements out of the order until they enter with fresh initiative", () => {
  const ogre: Combatant = { ...row("ogre", 0), waiting: true, dexMod: -1 };
  const fight = nextTurn(encounter([row("a", 15), row("b", 10), row("c", 5), ogre]));
  expect(initiativeOrder(fight.combatants).map(entry => entry.id)).toEqual(["a", "b", "c"]);
  const turnB = nextTurn(fight);
  expect(turnB.activeId).toBe("b");
  // Enters mid-round with 19 (already passed): waits for next round instead of jumping in.
  const entered = enterCombat(turnB, ["ogre"], () => d(20, 20));
  expect(entered.combatants.find(entry => entry.id === "ogre")).toMatchObject({ initiative: 19 });
  expect(entered.combatants.find(entry => entry.id === "ogre")?.waiting).toBeUndefined();
  expect(entered.acted).toEqual(["a", "ogre"]);
  expect(nextTurn(entered).activeId).toBe("c");
  expect(nextTurn(nextTurn(entered))).toMatchObject({ round: 2, activeId: "ogre" });
  // Enters with a later score: acts this round.
  const late = enterCombat(turnB, ["ogre"], () => d(4, 20));
  expect(late.acted).toEqual(["a"]);
  expect(nextTurn(nextTurn(late)).activeId).toBe("ogre");
  // Holding back removes it from the order and from acted; the active creature cannot be held back.
  expect(holdBack(turnB, "b")).toBe(turnB);
  expect(initiativeOrder(holdBack(turnB, "a").combatants).map(entry => entry.id)).toEqual(["b", "c"]);
  expect(addCombatant({ ...encounter([]), round: 1 }, ogre).activeId).toBeNull();
});

it("counts only enemies toward difficulty and never awards XP for allies", () => {
  const rows: Combatant[] = [
    { ...row("orc", 1), kind: "monster", xp: 100, hp: 0, defeated: true },
    { ...row("guard", 1), kind: "monster", xp: 25, hp: 0, defeated: true, side: "ally" },
    { ...row("deer", 1), kind: "monster", xp: 10, hp: 0, defeated: true, side: "neutral" },
    { ...row("reserve", 1), kind: "monster", xp: 450, hp: 0, waiting: true },
    { ...row("nara", 1), kind: "pc" },
  ];
  expect(combatSummary(encounter(rows), 2)).toMatchObject({ xp: 110, perPc: 55 });
  expect(enemyXp(encounter(rows))).toEqual([100, 450]);
  // Switching sides mid-combat changes the count.
  expect(enemyXp(encounter(rows.map(entry => entry.id === "guard" ? { ...entry, side: "enemy" as const } : entry))))
    .toEqual([100, 25, 450]);
});

it("rolls one initiative for a group that acts consecutively and moves together", () => {
  let next = 0;
  const template = creatureTemplate("Wolf", { dex: 14 });
  const wolves = creatureCombatants(template, [], 3, { newId: () => "id" + next++, roll: rolls(d(10, 20), d(2, 20)),
    groupInitiative: true });
  expect(new Set(wolves.map(entry => entry.initiative))).toEqual(new Set([12]));
  expect(new Set(wolves.map(entry => entry.group))).toEqual(new Set(["id0"]));
  const fight = addCombatants(encounter([{ ...row("pc", 12), kind: "pc" }, row("orc", 13)]), wolves);
  expect(initiativeOrder(fight.combatants).map(entry => entry.name)).toEqual(["orc", "pc", "Wolf 1", "Wolf 2", "Wolf 3"]);
  const moved = setInitiative(fight, wolves[1]!.id, 20);
  expect(initiativeOrder(moved.combatants).map(entry => entry.name)).toEqual(["Wolf 1", "Wolf 2", "Wolf 3", "orc", "pc"]);
  const rerolled = rollMonsterInitiative(fight, rolls(d(3, 20), d(18, 20), d(1, 20)));
  expect(rerolled.combatants.map(entry => entry.initiative)).toEqual([12, 3, 20, 20, 20]);
  const single = creatureCombatants(template, [], 1, { newId: () => "solo", groupInitiative: true, waiting: true });
  expect(single[0]).toMatchObject({ waiting: true });
  expect(single[0]!.group).toBeUndefined();
});

it("re-sorts the order when a score is edited, keeping the turn bookkeeping", () => {
  const started = nextTurn(encounter([row("a", 15), row("b", 10), row("c", 5)]));
  const edited = setInitiative(started, "c", 12);
  expect(initiativeOrder(edited.combatants).map(entry => entry.id)).toEqual(["a", "c", "b"]);
  expect(nextTurn(edited).activeId).toBe("c");
  const tie = setInitiative(started, "c", 15);
  expect(initiativeOrder(tie.combatants).map(entry => entry.id)).toEqual(["a", "c", "b"]);
});

it("starts a prepared combat in one tap: rolls monsters, waits for missing PC initiative, leaves running fights alone", () => {
  const goblin = { ...row("goblin", 0), dexMod: 2 };
  const roll = () => 0.5; // d20 → 11
  const started = startPrepared(encounter([goblin, row("ogre", 0)]), roll);
  expect(started.needsParty).toBe(false);
  expect(started.encounter.round).toBe(1);
  expect(started.encounter.combatants.map(item => item.initiative)).toEqual([13, 11]);
  expect(started.encounter.activeId).toBe("goblin");

  const pc = { ...row("hero", 0), kind: "pc" as const };
  const waiting = startPrepared(encounter([goblin, pc]), roll);
  expect(waiting).toMatchObject({ needsParty: true, encounter: { round: 0 } });
  expect(waiting.encounter.combatants[0]!.initiative).toBe(13);

  // Monster initiative the DM already set is kept; with every PC rolled the fight starts.
  const ready = startPrepared(encounter([row("wolf", 7), { ...pc, initiative: 15 }]), roll);
  expect(ready.encounter.combatants.map(item => item.initiative)).toEqual([7, 15]);
  expect(ready.encounter).toMatchObject({ round: 1, activeId: "hero" });
  const running = { ...ready.encounter };
  expect(startPrepared(running, roll).encounter).toBe(running);
  const finished = { ...encounter([goblin]), finished: true };
  expect(startPrepared(finished, roll).encounter).toBe(finished);
});

it("summarises a roster by creature name without PCs or lair", () => {
  expect(rosterSummary([row("Goblin 1", 0), row("Goblin 2", 0), row("Bugbear", 0), { ...row("Hero", 0), kind: "pc" },
    { ...row("Lair", 20), kind: "lair" }])).toBe("Goblin ×2, Bugbear");
});

it("preserves waiting reinforcements when reordering active combatants", () => {
  const wolf1: Combatant = { ...row("wolf1", 0), waiting: true };
  const wolf2: Combatant = { ...row("wolf2", 0), waiting: true, group: "pack" };
  const initial = encounter([row("a", 15), row("b", 15), row("c", 10), wolf1, wolf2]);

  // Same-score tie-break reorder preserves reinforcements untouched.
  const tied = reorderCombatants(initial, "b", "a");
  expect(initiativeOrder(tied.combatants).map(entry => entry.id)).toEqual(["b", "a", "c"]);
  expect(tied.combatants.filter(entry => entry.waiting)).toEqual([wolf1, wolf2]);

  // Cross-score reorder (upward) updates initiative and keeps reinforcements untouched.
  const movedUp = reorderCombatants(tied, "c", "b");
  expect(initiativeOrder(movedUp.combatants).map(entry => [entry.id, entry.initiative])).toEqual([
    ["c", 15], ["b", 15], ["a", 15],
  ]);
  expect(movedUp.combatants.filter(entry => entry.waiting)).toEqual([wolf1, wolf2]);

  // Cross-score reorder (downward) updates initiative and keeps reinforcements untouched.
  const downBase = encounter([row("high", 20), row("mid", 14), row("low", 8), wolf1]);
  const movedDown = reorderCombatants(downBase, "high", "mid");
  expect(initiativeOrder(movedDown.combatants).map(entry => [entry.id, entry.initiative])).toEqual([
    ["mid", 14], ["high", 14], ["low", 8],
  ]);
  expect(movedDown.combatants.filter(entry => entry.waiting)).toEqual([wolf1]);
});

it("moves grouped combatants together when changing initiative score and enforces reorder guards", () => {
  const wolf1: Combatant = { ...row("w1", 10), group: "g1" };
  const wolf2: Combatant = { ...row("w2", 10), group: "g1" };
  const wolfDown: Combatant = { ...row("w3", 10), group: "g1", hp: 0, defeated: true };
  const wolfWaiting: Combatant = { ...row("w4", 0), group: "g1", waiting: true };
  const lair: Combatant = { ...row("lair", 20), kind: "lair", hp: 0, maxHp: 0 };
  const state = encounter([lair, row("orc", 18), row("pc", 15), wolf1, wolf2, wolfDown, wolfWaiting]);

  // Dragging one member of a group upward onto a different score moves the whole active group together.
  const movedUp = reorderCombatants(state, "w2", "pc");
  expect(initiativeOrder(movedUp.combatants).map(entry => [entry.id, entry.initiative])).toEqual([
    ["lair", 20], ["orc", 18], ["w1", 15], ["w2", 15], ["pc", 15], ["w3", 15],
  ]);
  expect(movedUp.combatants.find(entry => entry.id === "w4")).toEqual(wolfWaiting);

  // Dragging one member of a group downward onto a different score moves the group after the target.
  const movedDown = reorderCombatants(movedUp, "w1", "pc");
  // Same score (15): swaps individual tie order without collapsing the group or dropping waiting rows.
  expect(initiativeOrder(movedDown.combatants).map(entry => [entry.id, entry.initiative])).toEqual([
    ["lair", 20], ["orc", 18], ["w2", 15], ["pc", 15], ["w1", 15], ["w3", 15],
  ]);
  expect(movedDown.combatants.find(entry => entry.id === "w4")).toEqual(wolfWaiting);

  const packHigh = encounter([
    { ...row("w1", 16), group: "g1" },
    { ...row("w2", 16), group: "g1" },
    row("pc", 12),
    row("goblin", 8),
    wolfWaiting,
  ]);
  const dropped = reorderCombatants(packHigh, "w1", "goblin");
  expect(initiativeOrder(dropped.combatants).map(entry => [entry.id, entry.initiative])).toEqual([
    ["pc", 12], ["goblin", 8], ["w1", 8], ["w2", 8],
  ]);
  expect(dropped.combatants.find(entry => entry.id === "w4")).toEqual(wolfWaiting);

  // Guards: lair, defeated mismatch, waiting, missing, or identical IDs are no-ops.
  expect(reorderCombatants(state, "lair", "orc")).toBe(state);
  expect(reorderCombatants(state, "orc", "lair")).toBe(state);
  expect(reorderCombatants(state, "orc", "w3")).toBe(state);
  expect(reorderCombatants(state, "w4", "orc")).toBe(state);
  expect(reorderCombatants(state, "orc", "orc")).toBe(state);
  expect(reorderCombatants(state, "missing", "orc")).toBe(state);
});

it("computes concentration DCs across damage ranges and elapsed combat seconds", () => {
  expect(concentrationDc(0)).toBe(10);
  expect(concentrationDc(1)).toBe(10);
  expect(concentrationDc(20)).toBe(10);
  expect(concentrationDc(21)).toBe(10);
  expect(concentrationDc(22)).toBe(11);
  expect(concentrationDc(45)).toBe(22);

  const caster: Combatant = { ...row("mage", 15), kind: "pc", hp: 40, maxHp: 40, concentration: { spell: "Haste" } };
  const hit1 = adjustHp(caster, -24);
  expect(hit1.concentration).toEqual({ spell: "Haste", checks: [12] });
  // Each damage source asks for its own save.
  const hit2 = adjustHp(hit1, -6);
  expect(hit2.concentration).toEqual({ spell: "Haste", checks: [12, 10] });
  // Healing does not alter concentration.
  expect(adjustHp(hit2, 5).concentration).toEqual({ spell: "Haste", checks: [12, 10] });
  expect(resolveSave(hit2, true).concentration).toEqual({ spell: "Haste", checks: [10] });
  expect(resolveSave(resolveSave(hit2, true), true).concentration).toEqual({ spell: "Haste" });
  expect(resolveSave(hit2, false).concentration).toBeUndefined();
  // Encounters stored before this kept a single DC.
  const stored: Combatant = { ...caster, concentration: { spell: "Haste", dc: 14 } };
  expect(pendingSaves(stored)).toEqual([14]);
  expect(adjustHp(stored, -2).concentration).toEqual({ spell: "Haste", checks: [14, 10] });
  expect(resolveSave(stored, true).concentration).toEqual({ spell: "Haste" });
  // Dropping to 0 HP breaks concentration.
  expect(adjustHp(hit2, -50).concentration).toBeUndefined();

  expect(combatSeconds(0)).toBe(0);
  expect(combatSeconds(1)).toBe(6);
  expect(combatSeconds(3)).toBe(18);
  expect(combatSeconds(-2)).toBe(0);
});

it("tracks schema-compatible exhaustion levels 1–6 and preserves other conditions", () => {
  const base: Combatant = {
    ...row("scout", 12),
    conditions: [{ id: "p1", name: "Prone", kind: "prone", turns: null }],
  };
  let seq = 0;
  const newId = () => "ex-" + ++seq;
  const label = (lvl: number) => `Exhaustion ${lvl}`;

  expect(exhaustionLevel(base.conditions)).toBe(0);
  expect(conditionExhaustionLevel({ kind: "exhaustion" })).toBe(1);
  expect(conditionExhaustionLevel({ kind: "exhaustion:5" })).toBe(5);
  expect(conditionExhaustionLevel({ kind: "exhaustion:7" })).toBeUndefined();
  expect(conditionExhaustionLevel({ kind: "prone" })).toBeUndefined();

  const lvl2 = setExhaustion(base, 2, newId, label);
  expect(exhaustionLevel(lvl2.conditions)).toBe(2);
  expect(lvl2.conditions).toEqual([
    { id: "p1", name: "Prone", kind: "prone", turns: null },
    { id: "ex-1", name: "Exhaustion 2", kind: "exhaustion:2", turns: null },
  ]);

  // Updating level reuses the same condition ID and clamps above 6.
  const lvl6 = setExhaustion(lvl2, 9, newId, label);
  expect(exhaustionLevel(lvl6.conditions)).toBe(6);
  expect(lvl6.conditions[1]).toEqual({ id: "ex-1", name: "Exhaustion 6", kind: "exhaustion:6", turns: null });

  // Exhaustion persists across turn advances.
  const advanced = nextTurn(nextTurn(encounter([lvl6, row("goblin", 5)])));
  expect(exhaustionLevel(advanced.combatants[0]!.conditions)).toBe(6);

  // Level 0 clears exhaustion (including legacy plain `kind: "exhaustion"`).
  const legacy: Combatant = { ...row("hero", 10), conditions: [{ id: "old", name: "Exhaustion", kind: "exhaustion", turns: null }] };
  expect(exhaustionLevel(legacy.conditions)).toBe(1);
  expect(setExhaustion(legacy, 0, newId, label).conditions).toEqual([]);
  expect(setExhaustion(lvl6, 0, newId, label).conditions).toEqual([{ id: "p1", name: "Prone", kind: "prone", turns: null }]);
});

it("duplicates an encounter into a clean prepared copy with fresh IDs and remapped groups", () => {
  const source: Encounter = {
    ...encounter([
      {
        id: "m1", name: "Wolf 1", kind: "monster", initiative: 14, hp: 2, maxHp: 11, ac: 13, group: "pack-old",
        tempHp: 4, reactionUsed: true, concentration: { spell: "Hunter's Mark", dc: 10 }, note: "Alpha",
        conditions: [{ id: "c1", name: "Prone", kind: "prone", turns: null }],
        legendary: { max: 3, used: 2 },
        resources: [{ id: "r0", name: "Howl", kind: "recharge", max: 1, used: 1, recharge: 5, lastRoll: 3 }],
      },
      {
        id: "m2", name: "Wolf 2", kind: "monster", initiative: 14, hp: 0, maxHp: 11, ac: 13, group: "pack-old",
        defeated: true, conditions: [],
      },
      {
        id: "m3", name: "Shade", kind: "monster", initiative: 8, hp: 0, maxHp: 0, defeated: false, waiting: true, conditions: [],
      },
      {
        id: "pc1", name: "Nara", kind: "pc", initiative: 18, hp: 0, maxHp: 25, ac: 16,
        deathSaves: { successes: 1, failures: 2 }, conditions: [],
      },
    ]),
    id: "enc-old",
    campaignId: "camp-1",
    name: "Forest ambush",
    round: 4,
    activeId: "m1",
    acted: ["pc1"],
    finished: true,
    log: [{ id: "l1", at: "2026-01-01T00:00:00.000Z", text: "Started" }],
  };

  let idSeq = 0;
  const newId = () => "fresh-" + ++idSeq;
  const fresh = () => ({ id: "enc-new", createdAt: "t1", updatedAt: "t1", version: 0, deletedAt: null });

  const copy = duplicateEncounter(source, "Forest ambush (copy)", fresh, newId);
  expect(copy).toMatchObject({
    id: "enc-new",
    campaignId: "camp-1",
    name: "Forest ambush (copy)",
    round: 0,
    activeId: null,
    acted: [],
    finished: false,
  });
  expect(copy.log).toBeUndefined();
  expect(copy.combatants).toHaveLength(4);
  expect(copy.combatants.map(c => c.id)).not.toContain("m1");
  expect(copy.combatants.map(c => c.id)).not.toContain("pc1");
  expect(new Set(copy.combatants.map(c => c.id)).size).toBe(4);

  const [w1, w2, shade, pc] = copy.combatants;
  expect(w1).toMatchObject({
    name: "Wolf 1", hp: 11, maxHp: 11, ac: 13, note: "Alpha", conditions: [],
    legendary: { max: 3, used: 0 },
    resources: [{ id: "r0", name: "Howl", kind: "recharge", max: 1, used: 0, recharge: 5 }],
  });
  expect(w1!.tempHp).toBeUndefined();
  expect(w1!.reactionUsed).toBeUndefined();
  expect(w1!.concentration).toBeUndefined();
  expect(w1!.resources![0]!.lastRoll).toBeUndefined();
  expect(w1!.group).toBeTruthy();
  expect(w1!.group).not.toBe("pack-old");
  expect(w2!.group).toBe(w1!.group);
  expect(w2!.hp).toBe(11);
  expect(w2!.defeated).toBeUndefined();
  expect(shade).toMatchObject({ hp: 0, maxHp: 0, defeated: false, waiting: true });
  expect(pc).toMatchObject({ name: "Nara", hp: 25, maxHp: 25, conditions: [] });
  expect(pc!.deathSaves).toBeUndefined();
});

it("ends concentration with 2014 incapacitating conditions and reports only what the rules ended", () => {
  const caster: Combatant = { ...row("mage", 15), concentration: { spell: "Bless" } };
  const effect = (kind: string) => ({ id: kind, name: kind, kind, turns: null });
  const state = encounter([caster]);
  expect(addCondition(caster, state, effect("prone"), "manual").concentration).toEqual({ spell: "Bless" });
  for (const kind of ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"]) {
    const next = { ...state, combatants: [addCondition(caster, state, effect(kind), "manual")] };
    expect(next.combatants[0]!.concentration).toBeUndefined();
    expect(concentrationEnded(state, next)).toEqual(["mage"]);
  }
  expect(concentrationEnded(state, applyHp(state, ["mage"], -3))).toEqual(["mage"]);
  expect(concentrationEnded(state, { ...state, combatants: [resolveSave(caster, false)] })).toEqual([]);
});

it("clears 2014 surprise at the end of the creature's own first turn", () => {
  const before = encounter([row("a", 14), row("b", 10)]);
  const surprise = { id: "s", name: "Surprised", kind: "surprised", turns: null };
  let state = nextTurn({ ...before, combatants: before.combatants.map(item => item.id === "b" ? addCondition(item, before, surprise, "source") : item) });
  expect(names(state, "b")).toEqual(["s"]);
  state = nextTurn(state);
  expect(state.activeId).toBe("b");
  expect(names(state, "b")).toEqual(["s"]);
  expect(names(nextTurn(state), "b")).toEqual([]);
});

it.each(["defeated", "removed", "held back"])("ends timed conditions when their %s source's turn would have come", how => {
  for (const duration of ["round", "source"] as const) {
    let state = nextTurn(nextTurn(encounter([row("a", 20), row("mage", 15), row("b", 10), row("ogre", 5)])));
    expect(state.activeId).toBe("mage");
    state = { ...state, combatants: state.combatants.map(item => item.id === "ogre" ? addCondition(item, state, prone, duration) : item) };
    state = nextTurn(state);
    state = how === "defeated" ? applyHp(state, ["mage"], -9) : how === "removed" ? removeCombatant(state, "mage") : holdBack(state, "mage");
    state = nextTurn(nextTurn(state));
    // Round 2 before the mage's place in the order: still on.
    expect(state).toMatchObject({ round: 2, activeId: "a" });
    expect(names(state, "ogre")).toEqual(["prone"]);
    state = nextTurn(state);
    expect(state.activeId).toBe("b");
    expect(names(state, "ogre")).toEqual([]);
  }
});

it("ends conditions of a source that left while last in the order, and those already overdue in stored encounters", () => {
  let state = nextTurn(nextTurn(encounter([row("a", 20), row("mage", 5)])));
  state = { ...state, combatants: state.combatants.map(item => item.id === "a" ? addCondition(item, state, prone, "round") : item) };
  state = removeCombatant(state, "mage");
  expect(state).toMatchObject({ round: 2, activeId: "a" });
  expect(names(state, "a")).toEqual(["prone"]);
  expect(names(nextTurn(state), "a")).toEqual([]);
  const overdue = { ...prone, expiresOn: { combatantId: "gone", at: "start" as const, round: 2 } };
  const stored = { ...encounter([{ ...row("a", 20), conditions: [overdue] }, row("b", 5)]), round: 4, activeId: "a" };
  expect(names(nextTurn(stored), "a")).toEqual([]);
});

it("treats a real 0 as an initiative and a bare 0 as missing", () => {
  const pc: Combatant = { ...row("slow", 0), kind: "pc" };
  const fight = encounter([pc, { ...row("late", 0), kind: "pc" }, row("wolf", 7)]);
  expect(needsInitiative(pc)).toBe(true);
  const typed = setInitiative(fight, "slow", 0);
  expect(typed.combatants.map(needsInitiative)).toEqual([false, true, false]);
  expect(startPrepared(typed).needsParty).toBe(true);
  const rolled = rollMissingPcInitiative(typed, () => d(12, 20));
  expect(rolled.combatants.map(item => item.initiative)).toEqual([0, 12, 7]);
  expect(startPrepared(rolled)).toMatchObject({ needsParty: false, encounter: { round: 1, activeId: "late" } });
  // A d20 that adds up to 0 counts as rolled, for PCs and monsters alike.
  const clumsy = { ...pc, sheet: { initiativeBonus: -2 } };
  expect(rollMissingPcInitiative(encounter([clumsy]), () => d(2, 20)).combatants[0]).toMatchObject({ initiative: 0, rolled: true });
  const zombie = { ...row("zombie", 0), dexMod: -2 };
  const shambling = rollMonsterInitiative(encounter([zombie]), () => d(2, 20));
  expect(startPrepared(shambling, () => d(20, 20)).encounter.combatants[0]!.initiative).toBe(0);
  expect(startPrepared(encounter([zombie]), () => d(20, 20)).encounter.combatants[0]!.initiative).toBe(18);
});

it("lets reinforcements act this round when the active combatant is already defeated", () => {
  const ogre: Combatant = { ...row("ogre", 0), waiting: true };
  let state = nextTurn(encounter([row("a", 15), row("b", 10), ogre]));
  state = applyHp(state, ["a"], -9);
  const late = enterCombat(state, ["ogre"], () => d(4, 20));
  expect(late.acted).toEqual([]);
  expect(nextTurn(nextTurn(late))).toMatchObject({ round: 1, activeId: "ogre" });
  expect(enterCombat(state, ["ogre"], () => d(18, 20)).acted).toEqual(["ogre"]);
});

it("seats newcomers after ties and never lets them jump the running round", () => {
  const running = nextTurn(nextTurn(encounter([row("a", 15), row("b", 10), row("c", 5)])));
  expect(running.activeId).toBe("b");
  expect(addCombatant(running, row("late", 18)).acted).toEqual(["a", "late"]);
  expect(addCombatant(running, row("tied", 10)).acted).toEqual(["a"]);
  expect(nextTurn(addCombatant(running, row("tied", 10))).activeId).toBe("tied");
  const arranged = encounter([{ ...row("south", 8), order: 0 }, { ...row("north", 8), order: 1 }, { ...row("west", 0), waiting: true }]);
  expect(initiativeOrder(addCombatant(arranged, row("east", 8)).combatants).map(item => item.id)).toEqual(["south", "north", "east"]);
  expect(initiativeOrder(enterCombat(arranged, ["west"], () => d(8, 20)).combatants).map(item => item.id)).toEqual(["south", "north", "west"]);
});
