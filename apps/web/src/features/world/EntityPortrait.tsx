import { useState } from "react";
import type { Entity, EntityType } from "@dmsp/shared";
import { entityImageUrl } from "./requests.js";

const symbols: Record<EntityType, string> = {
  location: "\u2727", npc: "\u265f", faction: "\u2691", shop: "\u2696", item: "\u25c8",
  monster: "\u2726", threat: "\u26a0", pc: "\u265e", document: "\u25a4",
};

export function EntityPortrait({ entity, thumbnail = false }: { entity: Entity; thumbnail?: boolean }) {
  const src = entity.imageAssetId ? entityImageUrl(entity.campaignId, entity.imageAssetId) : undefined;
  return <Portrait key={src} src={src} entity={entity} thumbnail={thumbnail} />;
}

function Portrait({ src, entity, thumbnail }: { src?: string; entity: Entity; thumbnail: boolean }) {
  const [failed, setFailed] = useState(false);
  return <span className={thumbnail ? "world-portrait world-thumb" : "world-portrait world-cover"} data-type={entity.type}>
    {src && !failed
      ? <img src={src} alt={thumbnail ? "" : entity.name} loading={thumbnail ? "lazy" : undefined} onError={() => setFailed(true)} />
      : <span aria-hidden="true">{symbols[entity.type]}</span>}
  </span>;
}
