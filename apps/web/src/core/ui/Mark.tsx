/**
 * The leading slot of a row or card: the entry's photo, or its type icon while there is none to show (no photo, still
 * loading, or it failed). Always one of the two in the same box, so names line up down a list and nothing moves. The
 * photo takes over once it is decoded, so the box is never blank.
 *
 *   <Mark icon={entityIcon(entry.type)} entity={entry.type} image={url} />
 *
 * The size is --mark. Give `alt` only where the photo is content of its own (an entry's cover).
 */
import { useState, type CSSProperties } from "react";
import type { EntityType } from "@dmsp/shared";
import { Icon, type IconName } from "./Icon.js";

export interface MarkProps {
  icon: IconName;
  entity?: EntityType;
  image?: string;
  alt?: string;
  className?: string;
}

export function Mark({ icon, entity, image, alt = "", className }: MarkProps) {
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  return <span className={"ui-mark" + (className ? " " + className : "")}
    style={entity ? { "--mark-tone": `var(--entity-${entity})` } as CSSProperties : undefined}>
    {(!image || image !== loaded) && <Icon name={icon} />}
    {image && image !== failed && <img src={image} alt={alt} loading={alt ? undefined : "lazy"} decoding="sync" draggable={false}
      onLoad={event => void event.currentTarget.decode().catch(() => {}).then(() => setLoaded(image))} onError={() => setFailed(image)} />}
  </span>;
}
