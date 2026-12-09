import { API_BASE, Campaign, ROUTES, newSyncFields, type SyncFields } from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { sessionJournal } from "../sessions/index.js";
import type { Db } from "../../db/db.js";
import { WorldError, invalid, notFound, syncedStore } from "../world/repository.js";
import { advanceTime, dateLabel, encodeDate, Months, readDate, validateDate, WorldDate } from "./calendar.js";
import { Calendar, Clock, ClockState, Id, PartyMapMove, Version, WorldEvent } from "./model.js";

const Scope = z.object({ campaignId: Id });
const EntityScope = Scope.extend({ entityId: Id });
const ClockScope = EntityScope.extend({ clockId: Id });
const CalendarAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("configure"), months: Months, date: WorldDate }),
  z.object({ action: z.literal("set_date"), date: WorldDate }),
  z.object({ action: z.literal("free_date"), date: z.string().trim().max(240).nullable() }),
  z.object({ action: z.literal("advance"), days: z.number().int().min(1).max(1000000) }),
]).and(z.object({ version: Version }));
const Activity = z.discriminatedUnion("activity", [
  z.object({ activity: z.literal("travel"), originId: Id, destinationId: Id, pace: z.string().trim().max(120).optional() }),
  z.object({ activity: z.literal("shortRest") }),
  z.object({ activity: z.literal("longRest") }),
]).and(z.object({
  version: Version, sessionId: Id, minutes: z.number().int().min(1).max(1440000000),
  language: z.enum(["en", "es"]).default("en"),
  note: z.string().trim().max(1000).optional(),
  clocks: z.array(z.object({ id: Id, version: Version })).default([]),
  unit: z.enum(["hour", "day"]).default("hour"),
  map: PartyMapMove.optional(),
}));
const ClockAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("adjust"), delta: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ action: z.literal("set"), filled: z.number().int().min(0).max(24) }),
  z.object({ action: z.literal("archive") }),
]).and(z.object({ version: Version }));
const NewClock = ClockState.omit({ filled: true }).extend({ id: Id });
const PageQuery = z.object({
  cursor: Id.optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).default("50"),
});

function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) invalid(result.error.issues.map(issue => issue.message).join(", "));
  return result.data;
}

function checkVersion(record: SyncFields, version: number) {
  if (record.version !== version) throw new WorldError(409, "version_conflict", "Record version has changed");
}

function nextVersion(record: SyncFields) {
  return { ...record, version: record.version + 1, updatedAt: new Date().toISOString() };
}

function page<T extends { id: string }>(records: T[], limit: number) {
  const items = records.slice(0, limit);
  return { items, nextCursor: records.length > limit ? items.at(-1)!.id : null };
}

export default (async (app, { db }) => {
  const path = API_BASE + ROUTES.world;
  const entityPath = path + "/entities/:entityId";
  const campaigns = syncedStore(db, "campaigns", Campaign, ["name", "description", "currentDate"]);
  const calendars = syncedStore(db, "world_calendars", Calendar, ["campaignId", "months"], ["months"]);
  const clocks = syncedStore(db, "world_clocks", Clock, ["campaignId", "entityId", "name", "segments", "filled"]);
  const events = syncedStore<WorldEvent>(db, "world_events", WorldEvent,
    ["campaignId", "entityId", "clockId", "kind", "worldDate", "detail"], ["detail"]);
  const eligibleEntity = db.prepare(`
    SELECT id FROM entities
    WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL AND type IN ('faction', 'threat')
  `);
  const place = db.prepare(`SELECT name FROM entities
    WHERE campaign_id = ? AND id = ? AND deleted_at IS NULL AND type = 'location'`).pluck();
  const eventIds = db.prepare(`
    SELECT id FROM world_events
    WHERE campaign_id = ? AND entity_id IS ? AND deleted_at IS NULL
      AND (created_at, rowid) < (?, COALESCE((SELECT rowid FROM world_events WHERE id = ?), 0))
    ORDER BY created_at DESC, rowid DESC LIMIT ?
  `);

  function campaign(id: string) {
    const record = campaigns.get(id);
    if (!record || record.deletedAt) notFound();
    return record;
  }

  function requireOwner(campaignId: string, entityId: string) {
    const current = campaign(campaignId);
    if (!eligibleEntity.get(campaignId, entityId)) notFound();
    return current;
  }

  function settings(campaignId: string) {
    const row = calendars.get(campaignId);
    return row && !row.deletedAt ? row.months : null;
  }

  function calendarView(current: Campaign, months: Months | null) {
    return {
      version: current.version,
      currentDate: dateLabel(months, current.currentDate),
      months,
      date: months ? readDate(current.currentDate, months) : null,
    };
  }

  app.get(path + "/calendar", request => {
    const { campaignId } = parse(Scope, request.params);
    return db.transaction(() => calendarView(campaign(campaignId), settings(campaignId)))();
  });

  app.post(path + "/calendar", request => {
    const { campaignId } = parse(Scope, request.params);
    const input = parse(CalendarAction, request.body);
    return db.transaction(() => {
      const current = campaign(campaignId);
      checkVersion(current, input.version);
      const oldSettings = calendars.get(campaignId);
      const oldMonths = settings(campaignId);
      const before = dateLabel(oldMonths, current.currentDate);
      let months = oldMonths;
      let currentDate: string | null;
      let kind: "calendar_configured" | "date_set" | "date_advanced" = "date_set";
      switch (input.action) {
        case "configure":
          months = input.months;
          validateDate(months, input.date);
          currentDate = encodeDate(input.date);
          kind = "calendar_configured";
          break;
        case "free_date":
          months = null;
          currentDate = input.date || null;
          if (oldMonths) kind = "calendar_configured";
          break;
        case "set_date":
          if (!months) invalid("Configure the calendar before setting a structured date");
          validateDate(months, input.date);
          currentDate = encodeDate(input.date);
          break;
        case "advance":
          if (!months) invalid("Configure the calendar before advancing time");
          currentDate = advanceTime(months, current.currentDate, input.days * 1440);
          kind = "date_advanced";
          break;
      }
      if (JSON.stringify(months) !== JSON.stringify(oldMonths)) {
        const fields = oldSettings ? nextVersion(oldSettings) : { ...newSyncFields(), id: campaignId };
        calendars.save({ ...fields, campaignId, months, deletedAt: null }, !oldSettings);
      } else if (currentDate === current.currentDate) {
        return calendarView(current, months);
      }
      const saved = campaigns.save({ ...current, ...nextVersion(current), currentDate }, false);
      const after = dateLabel(months, currentDate);
      const event = { ...newSyncFields(), campaignId, entityId: null, clockId: null, worldDate: after };
      if (kind === "calendar_configured") {
        events.save({ ...event, kind, detail: { before, after, previousMonths: oldMonths, months } }, true);
      } else if (input.action === "advance") {
        events.save({ ...event, kind: "date_advanced", detail: { before, after, days: input.days } }, true);
      } else {
        events.save({ ...event, kind: "date_set", detail: { before, after } }, true);
      }
      return calendarView(saved, months);
    }).immediate();
  });

  app.get(path + "/clocks", request => {
    const { campaignId } = parse(Scope, request.params);
    const { cursor, limit } = parse(PageQuery, request.query);
    campaign(campaignId);
    return page(clocks.list([
      "campaign_id = ?", "deleted_at IS NULL", "id > ?",
      "entity_id IN (SELECT id FROM entities WHERE deleted_at IS NULL AND type IN ('faction', 'threat'))",
    ], [campaignId, cursor ?? ""], limit + 1), limit);
  });

  app.post(path + "/calendar/activity", request => {
    const { campaignId } = parse(Scope, request.params);
    const { version, clocks: selected, language, unit, map, ...input } = parse(Activity, request.body);
    return db.transaction(() => {
      const current = campaign(campaignId);
      checkVersion(current, version);
      const months = settings(campaignId);
      if (!months) invalid("Configure the calendar before advancing time");
      const journal = sessionJournal(db, campaignId, input.sessionId);
      const oldDate = current.currentDate;
      if (!oldDate) invalid("Set a valid world date before advancing time");
      if (map && (input.activity !== "travel" || map.destination.campaignId !== campaignId ||
          map.destination.kind !== "party" || map.destination.deletedAt !== null ||
          (map.previous && (map.previous.campaignId !== campaignId || map.previous.kind !== "party" ||
            map.previous.id !== map.destination.id || map.previous.mapId !== map.destination.mapId ||
            map.previous.version !== map.destination.version || map.previous.deletedAt !== null)))) {
        invalid("The party marker does not match the travel");
      }
      const currentDate = advanceTime(months, oldDate, input.minutes);
      const after = dateLabel(months, currentDate);
      const spanish = language === "es";
      let label = input.activity === "shortRest"
        ? (spanish ? "Descanso corto" : "Short rest") : (spanish ? "Descanso largo" : "Long rest");
      if (input.activity === "travel") {
        if (input.originId === input.destinationId) invalid("Choose different locations");
        const origin = place.get(campaignId, input.originId) as string | undefined;
        const destination = place.get(campaignId, input.destinationId) as string | undefined;
        if (!origin || !destination) notFound();
        label = spanish ? `Viaje de ${origin} a ${destination}` : `Travel from ${origin} to ${destination}`;
        if (input.pace) label += " · " + input.pace;
      }
      const amount = input.minutes / (unit === "day" ? 1440 : 60);
      const duration = new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(amount);
      const text = [label, duration, input.note].filter(Boolean).join(" · ");
      const event = { campaignId, worldDate: after };
      const unique = new Map(selected.map(clock => [clock.id, clock.version]));
      const undoClocks = [];
      for (const [id, clockVersion] of unique) {
        const clock = clocks.get(id);
        if (!clock || clock.deletedAt || clock.campaignId !== campaignId) notFound();
        requireOwner(campaignId, clock.entityId);
        checkVersion(clock, clockVersion);
        if (clock.filled >= clock.segments) invalid("Clock is full");
        const saved = clocks.save({ ...clock, ...nextVersion(clock), filled: clock.filled + 1 }, false);
        undoClocks.push({ id, version: saved.version });
        events.save({ ...newSyncFields(), ...event, entityId: clock.entityId, clockId: id,
          kind: "clock_adjusted", detail: { before: clock, after: saved } }, true);
      }
      const updated = campaigns.save({ ...current, ...nextVersion(current), currentDate }, false);
      const entry = { id: newSyncFields().id, text, at: new Date().toISOString() };
      events.save({ ...newSyncFields(), ...event, entityId: null, clockId: null, kind: "party_activity",
        detail: { ...input, before: dateLabel(months, oldDate), after,
          undo: { version: updated.version, date: oldDate, entryId: entry.id, clocks: undoClocks, map },
        } }, true);
      journal.write([...journal.log, entry]);
      return calendarView(updated, months);
    }).immediate();
  });

  app.post(path + "/events/:eventId/undo", request => {
    const { campaignId, eventId } = parse(Scope.extend({ eventId: Id }), request.params);
    return db.transaction(() => {
      const current = campaign(campaignId);
      const event = events.get(eventId);
      if (!event || event.deletedAt || event.campaignId !== campaignId || event.kind !== "party_activity") notFound();
      const { undo, sessionId } = event.detail;
      if (!undo) invalid("This activity lacks an undo record");
      checkVersion(current, undo.version);
      const months = settings(campaignId);
      const after = dateLabel(months, undo.date);
      const journal = sessionJournal(db, campaignId, sessionId);
      for (const { id, version } of undo.clocks) {
        const clock = clocks.get(id);
        if (!clock || clock.deletedAt || clock.campaignId !== campaignId) notFound();
        requireOwner(campaignId, clock.entityId);
        checkVersion(clock, version);
        const restored = clocks.save({ ...clock, ...nextVersion(clock), filled: clock.filled - 1 }, false);
        events.save({
          ...newSyncFields(), campaignId, entityId: clock.entityId, clockId: id, kind: "clock_adjusted",
          worldDate: after, detail: { before: clock, after: restored },
        }, true);
      }
      campaigns.save({ ...current, ...nextVersion(current), currentDate: undo.date }, false);
      journal.write(journal.log.filter(entry => entry.id !== undo.entryId));
      events.save({
        ...newSyncFields(), campaignId, entityId: null, clockId: null, kind: "party_activity_undone",
        worldDate: after, detail: { before: event.detail.after, after, activityId: event.id },
      }, true);
      return { map: undo.map };
    }).immediate();
  });

  const clocksPath = entityPath + "/clocks";

  app.get(clocksPath, request => {
    const { campaignId, entityId } = parse(EntityScope, request.params);
    const { cursor, limit } = parse(PageQuery, request.query);
    requireOwner(campaignId, entityId);
    return page(clocks.list(
      ["campaign_id = ?", "entity_id = ?", "deleted_at IS NULL", "id > ?"], [campaignId, entityId, cursor ?? ""], limit + 1,
    ), limit);
  });

  app.post(clocksPath, (request, reply) => {
    const { campaignId, entityId } = parse(EntityScope, request.params);
    const input = parse(NewClock, request.body);
    const saved = db.transaction(() => {
      const current = requireOwner(campaignId, entityId);
      if (clocks.get(input.id)) throw new WorldError(409, "already_exists", "Clock id already exists");
      const clock = clocks.save({ ...newSyncFields(), ...input, campaignId, entityId, filled: 0 }, true);
      events.save({
        ...newSyncFields(), campaignId, entityId, clockId: clock.id, kind: "clock_created",
        worldDate: dateLabel(settings(campaignId), current.currentDate), detail: { before: null, after: clock },
      }, true);
      return clock;
    }).immediate();
    return reply.code(201).send(saved);
  });

  app.post(clocksPath + "/:clockId/actions", request => {
    const { campaignId, entityId, clockId } = parse(ClockScope, request.params);
    const input = parse(ClockAction, request.body);
    return db.transaction(() => {
      const current = requireOwner(campaignId, entityId);
      const clock = clocks.get(clockId);
      if (!clock || clock.deletedAt || clock.campaignId !== campaignId || clock.entityId !== entityId) notFound();
      checkVersion(clock, input.version);
      const fields = nextVersion(clock);
      const archive = input.action === "archive";
      const filled = input.action === "set" ? input.filled : input.action === "adjust" ? clock.filled + input.delta : clock.filled;
      if (filled < 0 || filled > clock.segments) invalid("Clock progress is outside its segment range");
      const saved = clocks.save({ ...clock, ...fields, filled, deletedAt: archive ? fields.updatedAt : null }, false);
      events.save({
        ...newSyncFields(), campaignId, entityId, clockId, kind: archive ? "clock_archived" : "clock_adjusted",
        worldDate: dateLabel(settings(campaignId), current.currentDate),
        detail: { before: clock, after: archive ? null : saved },
      }, true);
      return saved;
    }).immediate();
  });

  function history(requestParams: unknown, query: unknown, scoped: boolean) {
    const { campaignId } = parse(Scope, requestParams);
    const entityId = scoped ? parse(EntityScope, requestParams).entityId : null;
    const { cursor, limit } = parse(PageQuery, query);
    return db.transaction(() => {
      if (entityId) requireOwner(campaignId, entityId);
      else campaign(campaignId);
      const anchor = cursor ? events.get(cursor) : undefined;
      if (cursor && (!anchor || anchor.campaignId !== campaignId || anchor.entityId !== entityId)) notFound();
      const ids = eventIds.all(campaignId, entityId, anchor?.createdAt ?? "\uffff", anchor?.id ?? "", limit + 1) as { id: string }[];
      return page(ids.map(({ id }) => events.get(id)!), limit);
    })();
  }

  app.get(path + "/events", request => history(request.params, request.query, false));
  app.get(entityPath + "/events", request => history(request.params, request.query, true));
}) satisfies FastifyPluginAsync<{ db: Db }>;
