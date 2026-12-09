import { createContext, useCallback, useContext, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../../../core/i18n.js";
import { Badge, Button, Icon, IconButton } from "../../../core/ui/index.js";
import { criticalDamage, rollExpression, type RollResult } from "./roll.js";
import "./dice.css";

type DiceRoll = RollResult & { id: number; label: string; damage?: string };

function useDiceState() {
  const [history, setHistory] = useState<DiceRoll[]>([]);
  const nextId = useRef(0);
  const roll = useCallback((expression: string, label = expression, damage?: string) => {
    const result = rollExpression(expression);
    if (!result) return null;
    const entry = { ...result, id: ++nextId.current, label, damage };
    setHistory(previous => [entry, ...previous].slice(0, 10));
    return result;
  }, []);
  return { history, roll, clear: () => setHistory([]) };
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

export function DiceTray() {
  const { history, roll, clear } = useDice();
  const [dismissed, setDismissed] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const latest = history[0];
  if (!latest) return null;
  const visible = latest.id !== dismissed;

  return <aside className="dice-tray" aria-label={t("dice.tray")}>
    <IconButton icon="dice" label={t("dice.tray")} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)} />
    {(visible || expanded) && <div className="dice-tray-body anim-pop">
      <div className="dice-tray-header">
        <Icon name="dice" />
        <strong>{t("dice.tray")}</strong>
        <Button onClick={clear}>{t("dice.clear")}</Button>
        <IconButton icon="close" label={t("dice.dismiss")} onClick={() => {
          setDismissed(latest.id);
          setExpanded(false);
        }} />
      </div>
      {(expanded ? history : [latest]).map(result => <div key={result.id} className="dice-result"
        role={result === latest ? "status" : undefined}>
        <strong>{result.label} · <span className="dice-total" aria-hidden="true"
          style={{ "--dice-count": result.total } as CSSProperties} /><span className="sr-only">{result.total}</span></strong>
        <span>({result.detail})</span>
        {result.natural === 20 && <Badge tone="warning">{t("dice.critical")}</Badge>}
        {result.natural === 1 && <Badge tone="danger">{t("dice.fumble")}</Badge>}
        {result === latest && result.damage && result.natural !== 1 && <Button onClick={() => {
          const critical = result.natural === 20;
          roll(critical ? criticalDamage(result.damage!) : result.damage!,
            result.label + " · " + t(critical ? "dice.critDamage" : "dice.damage"));
        }}>{t(result.natural === 20 ? "dice.critDamage" : "dice.addDamage")}</Button>}
      </div>)}
    </div>}
  </aside>;
}
