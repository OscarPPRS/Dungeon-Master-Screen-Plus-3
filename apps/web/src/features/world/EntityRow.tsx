import type { Entity } from "@dmsp/shared";
import { Link } from "react-router-dom";
import { t } from "../../core/i18n.js";
import { Icon, Mark, entityIcon, type MarkProps } from "../../core/ui/index.js";
import { entityImageUrl, worldUrl } from "./requests.js";

type Entry = Pick<Entity, "campaignId" | "id" | "name" | "type" | "imageAssetId">;

/** What a Mark or Card needs to show an entry: its photo, or its type icon. */
export function entityMark(entity: Pick<Entity, "campaignId" | "type" | "imageAssetId">): Pick<MarkProps, "icon" | "entity" | "image"> {
  return {
    icon: entityIcon(entity.type), entity: entity.type,
    image: entity.imageAssetId ? entityImageUrl(entity.campaignId, entity.imageAssetId) : undefined,
  };
}

/** The line under an entry's name. It names the type because a photo takes the place of the type icon. */
export function entityMeta(type: Entity["type"], place?: string | null) {
  const label = t(`world.type.${type}`);
  return place ? t("world.typeIn").replace("{type}", label).replace("{place}", place) : label;
}

/** An entry as a link in a .ui-rows list. */
export function EntityRow({ entity, table, meta }: { entity: Entry; table?: boolean; meta?: string }) {
  return <li><Link to={worldUrl(entity.campaignId, entity.id, table)}>
    <Mark {...entityMark(entity)} />
    <span>{entity.name}<small>{meta ?? entityMeta(entity.type)}</small></span>
    <Icon name="chevron-right" />
  </Link></li>;
}
