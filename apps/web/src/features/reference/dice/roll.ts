export type RollMode = "normal" | "advantage" | "disadvantage";
export type RollResult = {
  total: number;
  detail: string;
  natural?: 1 | 20;
  mode?: Exclude<RollMode, "normal">;
  kept?: number;
  dropped?: number;
};

const SINGLE_D20 = /^(?:1)?d20(?:[+-]\d+)*$/i;

/** Rolls expressions like "2d6+3", "1d20 - 1", "d8", or "4d6kh3". Returns null if unsupported. */
export function rollExpression(
  expression: string,
  random: () => number = Math.random,
  mode: RollMode = "normal",
): RollResult | null {
  const clean = expression.replace(/\s+/g, "");
  if (!/^[+-]?(\d*d\d+(?:k[hl]\d+)?|\d+)([+-](\d*d\d+(?:k[hl]\d+)?|\d+))*$/i.test(clean)) return null;
  const singleD20 = SINGLE_D20.test(clean);
  const advMode = singleD20 && mode !== "normal" ? mode : undefined;
  let total = 0;
  let natural: 1 | 20 | undefined;
  let kept: number | undefined;
  let dropped: number | undefined;
  const parts: string[] = [];
  for (const [, sign = "+", term = ""] of clean.matchAll(/([+-]?)(\d*d\d+(?:k[hl]\d+)?|\d+)/gi)) {
    const factor = sign === "-" ? -1 : 1;
    const dice = /^(\d*)d(\d+)(?:k([hl])(\d+))?$/i.exec(term);
    if (dice) {
      const count = Number(dice[1] || 1), faces = Number(dice[2]);
      const keepDir = dice[3]?.toLowerCase() as "h" | "l" | undefined;
      const keepCount = dice[4] ? Number(dice[4]) : undefined;
      if (count < 1 || count > 1000 || faces < 1 || faces > 1000000) return null;
      if (keepDir && (!keepCount || keepCount < 1 || keepCount > count)) return null;
      if (advMode && !keepDir && count === 1 && faces === 20) {
        const a = 1 + Math.floor(random() * 20);
        const b = 1 + Math.floor(random() * 20);
        kept = advMode === "advantage" ? Math.max(a, b) : Math.min(a, b);
        dropped = advMode === "advantage" ? Math.min(a, b) : Math.max(a, b);
        if (kept === 1 || kept === 20) natural = kept;
        total += factor * kept;
        parts.push(`${sign === "-" ? "-" : ""}[${kept}, ~~${dropped}~~]`);
        continue;
      }
      const rolls = Array.from({ length: count }, () => 1 + Math.floor(random() * faces));
      if (keepDir && keepCount) {
        const ranked = rolls.map((value, index) => ({ value, index }))
          .sort((a, b) => keepDir === "h" ? b.value - a.value || a.index - b.index : a.value - b.value || a.index - b.index);
        const keptIdx = new Set(ranked.slice(0, keepCount).map(item => item.index));
        const keptSum = rolls.reduce((sum, value, index) => sum + (keptIdx.has(index) ? value : 0), 0);
        total += factor * keptSum;
        parts.push(`${sign === "-" ? "-" : ""}[${rolls.map((v, i) => keptIdx.has(i) ? String(v) : `~~${v}~~`).join(", ")}]`);
      } else {
        if (singleD20 && (rolls[0] === 1 || rolls[0] === 20)) natural = rolls[0];
        total += factor * rolls.reduce((a, b) => a + b, 0);
        parts.push(`${sign === "-" ? "-" : ""}[${rolls.join(", ")}]`);
      }
    } else {
      total += factor * Number(term);
      parts.push(`${sign === "-" ? "-" : ""}${term}`);
    }
  }
  if (!Number.isSafeInteger(total)) return null;
  return {
    total,
    detail: parts.join(" + ").replace(/\+ -/g, "- "),
    ...(natural ? { natural } : {}),
    ...(advMode ? { mode: advMode, kept, dropped } : {}),
  };
}

export function isSingleD20Expression(expression: string): boolean {
  return SINGLE_D20.test(expression.replace(/\s+/g, ""));
}

export function criticalDamage(expression: string): string {
  return expression.replace(/(\d*)d(\d+)/gi, (_, count: string, faces: string) => `${Number(count || 1) * 2}d${faces}`);
}
