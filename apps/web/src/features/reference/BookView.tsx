import { BookEntry } from "@dmsp/render-5e";
import "@dmsp/render-5e/style.css";
import type { BookRecord } from "@dmsp/shared";
import { useState } from "react";

type OnRef = (ref: string, label: string) => void;

/** Rolls simple expressions like "2d6+3", "1d20 - 1" or "d8". Returns null if unsupported. */
export function rollExpression(expression: string, random: () => number = Math.random): { total: number; detail: string } | null {
  const clean = expression.replace(/\s+/g, "");
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/i.test(clean)) return null;
  let total = 0;
  const parts: string[] = [];
  for (const [, sign = "+", term = ""] of clean.matchAll(/([+-]?)(\d*d\d+|\d+)/gi)) {
    const factor = sign === "-" ? -1 : 1;
    const dice = /^(\d*)d(\d+)$/i.exec(term);
    if (dice) {
      const count = Number(dice[1] || 1), faces = Number(dice[2]);
      const rolls = Array.from({ length: count }, () => 1 + Math.floor(random() * faces));
      total += factor * rolls.reduce((a, b) => a + b, 0);
      parts.push(`${sign === "-" ? "-" : ""}[${rolls.join(", ")}]`);
    } else {
      total += factor * Number(term);
      parts.push(`${sign === "-" ? "-" : ""}${term}`);
    }
  }
  return { total, detail: parts.join(" + ").replace(/\+ -/g, "- ") };
}

/** Single entry point for drawing book content in the reference feature. */
export function BookView({ record, onRef }: { record: BookRecord; onRef: OnRef }) {
  const [lastRoll, setLastRoll] = useState<string | null>(null);
  const onRoll = (expression: string, label?: string) => {
    const result = rollExpression(expression);
    setLastRoll(result ? `${label ?? expression}: ${result.total}  (${result.detail})` : `${label ?? expression}: ${expression}`);
  };
  return (
    <article>
      {lastRoll && <p className="reference-roll" role="status" onClick={() => setLastRoll(null)}>🎲 {lastRoll}</p>}
      <BookEntry record={record} onRef={onRef} onRoll={onRoll} />
    </article>
  );
}
