export type PartySort = "name" | "perception";
export type PassiveSkill = "perception" | "insight" | "investigation";
export type CheckOutcome = "pass" | "fail" | "unknown";

/** By name, or by passive Perception (highest first; PCs without it last, then by name). */
export function sortParty<T extends { name: string; data: { passives: { perception?: number } } }>(pcs: readonly T[], sort: PartySort) {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  if (sort === "name") return [...pcs].sort(byName);
  const score = (pc: T) => pc.data.passives.perception ?? Number.NEGATIVE_INFINITY;
  return [...pcs].sort((a, b) => score(b) - score(a) || byName(a, b));
}

export function signed(value: number) {
  return value >= 0 ? "+" + value : "−" + Math.abs(value);
}

/** Compares a PC's passive score against a secret target DC (read-only DM check). */
export function evaluatePassiveCheck(score: number | undefined, dc: number): CheckOutcome {
  if (score === undefined || !Number.isFinite(dc)) return "unknown";
  return score >= dc ? "pass" : "fail";
}
