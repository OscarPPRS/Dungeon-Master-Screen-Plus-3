import { BookEntry } from "@dmsp/render-5e";
import "@dmsp/render-5e/style.css";
import type { BookRecord } from "@dmsp/shared";
import { t } from "../../core/i18n.js";
import { DiceScope, useDice } from "./dice/index.js";

/** Single entry point for drawing book content in the reference feature. */
type Props = { record: BookRecord; onRef: (ref: string, label: string) => void };

export function BookView(props: Props) {
  return <DiceScope><BookContent {...props} /></DiceScope>;
}

function BookContent({ record, onRef }: Props) {
  const { roll } = useDice();
  return <article>
    <BookEntry record={record} onRef={onRef} onRoll={(expression, label, context) => {
      const kind = context?.kind && t(context.kind === "attack" ? "dice.attack" : "dice.damage");
      const title = [record.name, context?.entry, kind].filter(Boolean).join(" · ");
      roll(expression, context?.entry || kind ? title : [record.name, label ?? expression].join(" · "),
        context?.damage);
    }} />
  </article>;
}
