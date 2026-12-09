/**
 * Icon set: Lucide line icons (ISC), shipped as path data only (see icon-data.ts / generate-icons.mjs).
 *
 *   <Icon name="map" />                      decorative: aria-hidden, sits next to visible text
 *   <Icon name="skull" label="Monster" />    meaningful on its own: role="img" + aria-label
 *   <Icon name={entityIcon(entity.type)} />  icon for a world entity type
 *
 * Size defaults to 1.25em so it follows the surrounding font size; pass a number for pixels.
 * Colour is currentColor: set `color` on the parent (e.g. var(--entity-npc)).
 * To add an icon: add a line to the table in generate-icons.mjs and run `node apps/web/src/core/ui/generate-icons.mjs`.
 * Names describe meaning, not drawing ("delete", not "trash").
 */
import type { EntityType } from "@dmsp/shared";
import type { CSSProperties } from "react";
import { iconData } from "./icon-data.js";

export type IconName = keyof typeof iconData;
export const iconNames = Object.keys(iconData) as IconName[];

const entityIcons: Record<EntityType, IconName> = {
  location: "castle", npc: "user", faction: "flag", shop: "store", item: "gem",
  monster: "skull", threat: "flame", pc: "shield", document: "scroll",
};

/** Icon for a world entity type. Pair with the `--entity-<type>` colour token. */
export function entityIcon(type: EntityType): IconName {
  return entityIcons[type] ?? "scroll";
}

export interface IconProps {
  name: IconName;
  /** Pixels or any CSS length. Default 1.25em. */
  size?: number | string;
  /** Accessible name. Omit when visible text already says the same thing. */
  label?: string;
  className?: string;
  style?: CSSProperties;
  strokeWidth?: number;
}

export function Icon({ name, size = "1.25em", label, className, style, strokeWidth = 1.85 }: IconProps) {
  return <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className ? "ui-icon " + className : "ui-icon"}
    style={style}
    focusable="false"
    {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    // Static, generated markup from icon-data.ts (never user content).
    dangerouslySetInnerHTML={{ __html: iconData[name] }}
  />;
}
