export type RollResult = { total: number; detail: string; natural?: 1 | 20 };

/** Rolls simple expressions like "2d6+3", "1d20 - 1" or "d8". Returns null if unsupported. */
export function rollExpression(expression: string, random: () => number = Math.random): RollResult | null {
  const clean = expression.replace(/\s+/g, "");
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/i.test(clean)) return null;
  let total = 0;
  let natural: 1 | 20 | undefined;
  const parts: string[] = [];
  for (const [, sign = "+", term = ""] of clean.matchAll(/([+-]?)(\d*d\d+|\d+)/gi)) {
    const factor = sign === "-" ? -1 : 1;
    const dice = /^(\d*)d(\d+)$/i.exec(term);
    if (dice) {
      const count = Number(dice[1] || 1), faces = Number(dice[2]);
      if (count < 1 || count > 1000 || faces < 1 || faces > 1000000) return null;
      const rolls = Array.from({ length: count }, () => 1 + Math.floor(random() * faces));
      if (/^(?:1)?d20(?:[+-]\d+)*$/i.test(clean) && (rolls[0] === 1 || rolls[0] === 20)) natural = rolls[0];
      total += factor * rolls.reduce((a, b) => a + b, 0);
      parts.push(`${sign === "-" ? "-" : ""}[${rolls.join(", ")}]`);
    } else {
      total += factor * Number(term);
      parts.push(`${sign === "-" ? "-" : ""}${term}`);
    }
  }
  if (!Number.isSafeInteger(total)) return null;
  return { total, detail: parts.join(" + ").replace(/\+ -/g, "- "), ...(natural ? { natural } : {}) };
}

export function criticalDamage(expression: string): string {
  return expression.replace(/(\d*)d(\d+)/gi, (_, count: string, faces: string) => `${Number(count || 1) * 2}d${faces}`);
}
