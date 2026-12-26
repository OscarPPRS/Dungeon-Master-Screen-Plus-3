/**
 * A whole number with one step down and up beside it, in a single field.
 *
 *   <Stepper label={t("encounters.count")} value={count} min={1} max={20} onChange={setCount} />
 *
 * `value` is NaN while the field is empty; the buttons then start from `min`.
 */
import { useId } from "react";
import { t } from "../i18n.js";
import { IconButton } from "./Button.js";

export interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

export function Stepper({ label, value, min, max, onChange }: StepperProps) {
  const id = useId();
  const empty = Number.isNaN(value);
  return <div className="ui-field">
    <label id={id + "-label"} htmlFor={id}>{label}</label>
    <div className="ui-stepper">
      <IconButton icon="minus" label={t("encounters.decrease")} aria-describedby={id + "-label"}
        disabled={value <= min} onClick={() => onChange(empty ? min : value - 1)} />
      <input id={id} required type="number" min={min} max={max} value={empty ? "" : value}
        onChange={event => onChange(event.target.valueAsNumber)} />
      <IconButton icon="plus" label={t("encounters.increase")} aria-describedby={id + "-label"}
        disabled={value >= max} onClick={() => onChange(empty ? min : value + 1)} />
    </div>
  </div>;
}
