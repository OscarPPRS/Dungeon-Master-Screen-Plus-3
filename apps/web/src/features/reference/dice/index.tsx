import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t, type MessageKey } from "../../../core/i18n.js";
import { Badge, Button, IconButton } from "../../../core/ui/index.js";
import { criticalDamage, rollExpression, type RollMode, type RollResult } from "./roll.js";
import "./dice.css";

type DiceRoll = RollResult & { id: number; label: string; damage?: string };

const POLYHEDRA = [4, 6, 8, 10, 12, 20, 100] as const;
const ROLL_MODES: readonly [RollMode, MessageKey][] = [
  ["normal", "dice.mode.normal"],
  ["advantage", "dice.mode.advantage"],
  ["disadvantage", "dice.mode.disadvantage"],
];

function useDiceState() {
  const [history, setHistory] = useState<DiceRoll[]>([]);
  const [open, setOpen] = useState(false);
  const nextId = useRef(0);
  const roll = useCallback((expression: string, label = expression, damage?: string, mode: RollMode = "normal") => {
    const result = rollExpression(expression, Math.random, mode);
    if (!result) return null;
    const entry = { ...result, id: ++nextId.current, label, damage };
    setHistory(previous => [entry, ...previous].slice(0, 10));
    return result;
  }, []);
  const clear = useCallback(() => setHistory([]), []);
  const toggle = useCallback(() => setOpen(previous => !previous), []);
  return { history, roll, clear, open, setOpen, toggle };
}

const DiceContext = createContext<ReturnType<typeof useDiceState> | null>(null);

export function DiceTrayProvider({ children }: { children: ReactNode }) {
  const dice = useDiceState();
  return <DiceContext.Provider value={dice}>{children}</DiceContext.Provider>;
}

/** Standalone consumers get a local tray until the shell supplies one. */
export function DiceScope({ children }: { children: ReactNode }) {
  const parent = useContext(DiceContext);
  return parent ? children : <DiceTrayProvider>{children}<DiceTray /></DiceTrayProvider>;
}

export function useDice() {
  const dice = useContext(DiceContext);
  if (!dice) throw new Error("useDice requires DiceTrayProvider");
  return dice;
}

function renderDetail(detail: string) {
  const parts = detail.split(/(~~\d+~~)/g);
  return parts.map((part, index) => {
    const dropped = /^~~(\d+)~~$/.exec(part);
    return dropped ? <del key={index} className="dice-dropped">{dropped[1]}</del> : <Fragment key={index}>{part}</Fragment>;
  });
}

/** Opens the tray; lives in the shell header so it never covers the page. */
export function DiceButton() {
  const { open, toggle } = useDice();
  return <IconButton variant="secondary" icon="dice" label={t("dice.tray")} title={t("dice.trayShortcut")}
    aria-expanded={open} aria-pressed={open} onClick={toggle} />;
}

export function DiceTray() {
  const { history, roll, clear, open, setOpen } = useDice();
  const [dismissed, setDismissed] = useState(0);
  const [mode, setMode] = useState<RollMode>("normal");
  const [expr, setExpr] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const latest = history[0];
  const toastVisible = Boolean(latest) && latest!.id !== dismissed;
  const panelOpen = open || toastVisible;

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  function handleQuickRoll(faces: number) {
    const activeMode = faces === 20 ? mode : "normal";
    const suffix = activeMode === "advantage" ? " " + t("dice.mode.advShort")
      : activeMode === "disadvantage" ? " " + t("dice.mode.disShort") : "";
    roll(`1d${faces}`, `d${faces}${suffix}`, undefined, activeMode);
    setInvalid(false);
  }

  function handleFreeRoll(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = expr.trim();
    if (!cleaned) return;
    const result = roll(cleaned, cleaned, undefined, mode);
    if (!result) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setExpr("");
  }

  async function copyResult(item: DiceRoll) {
    const plain = `${item.label}: ${item.total} (${item.detail.replace(/~~(\d+)~~/g, "$1")})`;
    try {
      await navigator.clipboard.writeText(plain);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId(current => current === item.id ? null : current), 1800);
    } catch {
      // Clipboard unavailable in insecure/headless contexts.
    }
  }

  if (!panelOpen) return null;
  return <aside className="dice-tray" aria-label={t("dice.tray")}>
    <div className="dice-tray-body anim-pop">
      <div className="dice-tray-header">
        <strong>{t("dice.tray")}</strong>
        {history.length > 0 && <Button variant="ghost" onClick={clear}>{t("dice.clear")}</Button>}
        <IconButton icon="close" label={t("dice.dismiss")} onClick={() => {
          if (latest) setDismissed(latest.id);
          setOpen(false);
        }} />
      </div>
      {open && <div className="dice-tray-controls">
        <div className="dice-mode-group ui-segmented" role="group" aria-label={t("dice.mode")}>
          {ROLL_MODES.map(([value, labelKey]) => <Button key={value} variant="ghost"
            aria-pressed={mode === value} onClick={() => setMode(value)}>{t(labelKey)}</Button>)}
        </div>
        <div className="dice-poly-grid" role="group" aria-label={t("dice.quickRoll")}>
          {POLYHEDRA.map(faces => <Button key={faces} variant="secondary" className="dice-poly-btn"
            onClick={() => handleQuickRoll(faces)}>d{faces}</Button>)}
        </div>
        <form className="dice-expr-form" onSubmit={handleFreeRoll}>
          <input ref={inputRef} type="text" value={expr} aria-label={t("dice.expression")}
            placeholder={t("dice.expressionPlaceholder")} aria-invalid={invalid || undefined}
            onChange={event => { setExpr(event.target.value); if (invalid) setInvalid(false); }} />
          <Button type="submit" variant="primary">{t("tables.roll")}</Button>
        </form>
        {invalid && <p role="alert" className="dice-error">{t("dice.invalidExpression")}</p>}
      </div>}
      {(open ? history : latest ? [latest] : []).map(result => <div key={result.id} className="dice-result"
        role={result === latest ? "status" : undefined}>
        <strong>{result.label}: <span className="dice-total" aria-hidden="true"
          style={{ "--dice-count": result.total } as CSSProperties} /><span className="sr-only">{result.total}</span></strong>
        <span className="dice-detail">({renderDetail(result.detail)})</span>
        {result.natural === 20 && <Badge tone="warning">{t("dice.critical")}</Badge>}
        {result.natural === 1 && <Badge tone="danger">{t("dice.fumble")}</Badge>}
        {result === latest && <IconButton className="dice-copy-btn" icon={copiedId === result.id ? "check" : "copy"}
          label={t(copiedId === result.id ? "dice.copied" : "dice.copy")}
          title={t(copiedId === result.id ? "dice.copied" : "dice.copy")}
          onClick={() => void copyResult(result)} />}
        {result === latest && result.damage && result.natural !== 1 && <Button onClick={() => {
          const critical = result.natural === 20;
          roll(critical ? criticalDamage(result.damage!) : result.damage!,
            result.label + ": " + t(critical ? "dice.critDamage" : "dice.damage"));
        }}>{t(result.natural === 20 ? "dice.critDamage" : "dice.addDamage")}</Button>}
      </div>)}
    </div>
  </aside>;
}
