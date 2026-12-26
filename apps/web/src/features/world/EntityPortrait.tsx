import { useState } from "react";
import type { Entity } from "@dmsp/shared";
import { Icon, entityIcon } from "../../core/ui/index.js";
import { entityImageUrl } from "./requests.js";

type PortraitEntity = Pick<Entity, "campaignId" | "imageAssetId" | "name" | "type">;

export function EntityPortrait({ entity, thumbnail = false }: { entity: PortraitEntity; thumbnail?: boolean }) {
  const src = entity.imageAssetId ? entityImageUrl(entity.campaignId, entity.imageAssetId) : undefined;
  return <Portrait key={src} src={src} entity={entity} thumbnail={thumbnail} />;
}

function Portrait({ src, entity, thumbnail }: { src?: string; entity: PortraitEntity; thumbnail: boolean }) {
  const [failed, setFailed] = useState(false);
  return <span className={thumbnail ? "world-portrait world-thumb" : "world-portrait world-cover"} data-type={entity.type}>
    {src && !failed
      ? <img src={src} alt={thumbnail ? "" : entity.name} loading={thumbnail ? "lazy" : undefined} onError={() => setFailed(true)} />
      : <span aria-hidden="true"><Icon name={entityIcon(entity.type)} style={{ color: `var(--entity-${entity.type})` }} /></span>}
  </span>;
}
