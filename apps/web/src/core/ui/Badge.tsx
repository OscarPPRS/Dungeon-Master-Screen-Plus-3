/**
 * Small labels.
 *
 *   <Badge tone="danger">{t("combat.bloodied")}</Badge>        status pill (tones: neutral accent danger ok warning info)
 *   <Badge tone="accent">3</Badge>                              count
 *   <Chip entity="npc">{t("world.type.npc")}</Chip>            entity-type chip with icon + colour
 *   <Chip icon="pin" onRemove={() => drop(tag)}>{tag}</Chip>   removable tag (remove button labelled "Remove {label}")
 *   <Chip selected onClick={toggle}>{t("filter.x")}</Chip>      filter chip: renders a toggle button (aria-pressed)
 */
import type { ReactNode } from "react";
import type { EntityType } from "@dmsp/shared";
import { t } from "../i18n.js";
import { Icon, entityIcon, type IconName } from "./Icon.js";

export type Tone = "neutral" | "accent" | "danger" | "ok" | "warning" | "info";

export function Badge({ tone = "neutral", icon, children, className }: {
  tone?: Tone; icon?: IconName; children: ReactNode; className?: string;
}) {
  return <span className={`ui-badge is-${tone}` + (className ? " " + className : "")}>
    {icon && <Icon name={icon} />}{children}
  </span>;
}

export interface ChipProps {
  children: ReactNode;
  entity?: EntityType;
  tone?: Tone;
  /** Icon; defaults to the entity icon. Pass false to hide it. */
  icon?: IconName | false;
  /** Makes the chip a toggle button. */
  onClick?: () => void;
  selected?: boolean;
  onRemove?: () => void;
  /** Plain-text name for the remove button when children are not a string. */
  removeLabel?: string;
  className?: string;
}

export function Chip({ children, entity, tone, icon, onClick, selected, onRemove, removeLabel, className }: ChipProps) {
  const glyph = icon === false ? undefined : icon ?? (entity ? entityIcon(entity) : undefined);
  const classes = ["ui-chip", entity && `is-entity-${entity}`, tone && `is-${tone}`, selected && "is-selected", className]
    .filter(Boolean).join(" ");
  const content = <>{glyph && <Icon name={glyph} />}<span>{children}</span></>;
  const name = removeLabel ?? (typeof children === "string" ? children : "");
  return <span className={classes}>
    {onClick ? <button type="button" className="ui-chip-main" aria-pressed={selected} onClick={onClick}>{content}</button>
      : <span className="ui-chip-main">{content}</span>}
    {onRemove && <button type="button" className="ui-chip-remove" onClick={onRemove}
      aria-label={t("ui.chip.remove").replace("{label}", name)}><Icon name="close" /></button>}
  </span>;
}
