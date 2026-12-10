import { MapMarker, SyncFields } from "@dmsp/shared";
import { z } from "zod";
import { Months } from "./calendar.js";

export const Id = SyncFields.shape.id;
export const Version = SyncFields.shape.version;

export const Calendar = SyncFields.extend({
  campaignId: Id,
  months: Months.nullable(),
});

export const ClockState = z.object({
  name: z.string().trim().min(1).max(120),
  segments: z.number().int().min(2).max(24),
  filled: z.number().int().min(0).max(24),
});
export const Clock = SyncFields.merge(ClockState).extend({
  campaignId: Id,
  entityId: Id,
});

export const PartyMapMove = z.object({
  previous: MapMarker.nullable(),
  destination: MapMarker,
});

const DateChange = z.object({ before: z.string().nullable(), after: z.string().nullable() });
/** A dated entity event (birth, deadline…) reached or passed when time advanced. */
export const ReachedDate = z.object({
  entityId: Id, entityName: z.string(), entityType: z.string(), eventId: Id,
  kind: z.string(), label: z.string(), date: z.string(),
});
export type ReachedDate = z.infer<typeof ReachedDate>;
export const TravelRolls = z.object({
  zoneId: Id,
  weather: z.array(z.object({ date: z.string(), condition: z.string(), temperature: z.string(), text: z.string() })),
  checks: z.object({ watches: z.number().int(), chance: z.number().int(), die: z.number().int(), total: z.number().int() }).nullable(),
  encounters: z.array(z.object({ day: z.number().int(), watch: z.number().int(), roll: z.number().int(), label: z.string() })),
});
export type TravelRolls = z.infer<typeof TravelRolls>;
const ClockChange = z.object({ before: ClockState.nullable(), after: ClockState.nullable() });
export const WorldEvent = SyncFields.extend({
  campaignId: Id,
  entityId: Id.nullable(),
  clockId: Id.nullable(),
  worldDate: z.string().nullable(),
}).and(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("date_set"), detail: DateChange }),
  z.object({
    kind: z.literal("calendar_configured"),
    detail: DateChange.extend({ previousMonths: Months.nullable(), months: Months.nullable() }),
  }),
  z.object({ kind: z.literal("date_advanced"), detail: DateChange.extend({ days: z.number().int().positive() }) }),
  z.object({ kind: z.literal("party_activity"), detail: DateChange.extend({
    activity: z.enum(["travel", "shortRest", "longRest"]), minutes: z.number().int().positive(),
    sessionId: Id, originId: Id.optional(), destinationId: Id.optional(), pace: z.string().optional(), note: z.string().optional(),
    travel: TravelRolls.optional(),
    reached: z.array(ReachedDate).optional(),
    undo: z.object({
      version: Version, date: z.string(), entryId: Id,
      /** Extra journal entries written by the activity (dates reached). */
      entryIds: z.array(Id).optional(),
      clocks: z.array(z.object({ id: Id, version: Version })),
      map: PartyMapMove.optional(),
    }).optional(),
  }) }),
  z.object({ kind: z.literal("dates_reached"), detail: DateChange.extend({
    items: z.array(ReachedDate), sessionId: Id.nullable(), entryId: Id.nullable(),
  }) }),
  z.object({ kind: z.literal("party_activity_undone"), detail: DateChange.extend({ activityId: Id }) }),
  z.object({ kind: z.literal("clock_created"), detail: ClockChange }),
  z.object({ kind: z.literal("clock_adjusted"), detail: ClockChange }),
  z.object({ kind: z.literal("clock_archived"), detail: ClockChange }),
]));

export type WorldEvent = z.infer<typeof WorldEvent>;
