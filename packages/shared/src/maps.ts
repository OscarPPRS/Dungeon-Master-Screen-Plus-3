import { z } from "zod";
import { SyncFields } from "./sync.js";

const Id = z.string().uuid();
const Dimension = z.number().int().positive();
const Sort = z.number().int().default(0);
const CampaignRecord = SyncFields.extend({ campaignId: Id });

export const CampaignMap = CampaignRecord.extend({
  name: z.string().trim().min(1),
  locationEntityId: Id.nullable().default(null),
  sort: Sort,
  /** Real-world distance across the full width of the image, in `scaleUnit`; null until the DM sets it. */
  scaleWidth: z.number().positive().nullable().default(null),
  scaleUnit: z.enum(["mi", "km"]).default("mi"),
});
export type CampaignMap = z.infer<typeof CampaignMap>;

export const MapVersion = CampaignRecord.extend({
  mapId: Id,
  name: z.string().trim().min(1),
  assetId: Id,
  width: Dimension,
  height: Dimension,
  sort: Sort,
});
export type MapVersion = z.infer<typeof MapVersion>;

export const MapMarker = CampaignRecord.extend({
  mapId: Id,
  mapVersionId: Id.nullable().default(null),
  kind: z.enum(["entity", "party", "note"]),
  entityId: Id.nullable().default(null),
  label: z.string().default(""),
  icon: z.string().default(""),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  childMapId: Id.nullable().default(null),
  hidden: z.boolean().default(false),
});
export type MapMarker = z.infer<typeof MapMarker>;

export const MapAsset = CampaignRecord.extend({
  fileName: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int().positive(),
  width: Dimension.nullable(),
  height: Dimension.nullable(),
});
export type MapAsset = z.infer<typeof MapAsset>;
