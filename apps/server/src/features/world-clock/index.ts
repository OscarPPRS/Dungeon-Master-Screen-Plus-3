import { randomInt } from "node:crypto";
import { CHECK_DICE, rollWatches, rollWeather, seasonOf, travelDays, watchName, weatherText } from "@dmsp/generators";
import {
  API_BASE, Campaign, DatedEvent, ROUTES, crossedDates, dayOrdinal, formatCalendarDate, newSyncFields, parseWorldDate,
  type SyncFields,
} from "@dmsp/shared";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { sessionJournal } from "../sessions/index.js";
import type { Db } from "../../db/db.js";
import { WorldError, invalid, notFound, syncedStore, worldRepository } from "../world/repository.js";
import { effectiveZone } from "../world/zones.js";
import { advanceDate, advanceTime, dateLabel, encodeDate, Months, readDate, validateDate, WorldDate } from "./calendar.js";
import { Calendar, Clock, ClockState, Id, PartyMapMove, Version, WorldEvent, type ReachedDate, type TravelRolls } from "./model.js";

const Scope = z.object({ campaignId: Id });
const EntityScope = Scope.extend({ entityId: Id });
const ClockScope = EntityScope.extend({ clockId: Id });
const CalendarAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("configure"), months: Months, date: WorldDate }),
  z.object({ action: z.literal("set_date"), date: WorldDate }),
  z.object({ action: z.literal("free_date"), date: z.string().trim().max(240).nullable() }),
  z.object({ action: z.literal("advance"), days: z.number().int().min(1).max(1000000) }),
]).and(z.object({
  version: Version, language: z.enum(["en", "es"]).default("en"),
  /** Session whose journal records dates reached; defaults to the most recently edited open session. */
  sessionId: Id.optional(),
}));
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
  /** Travel only: roll daily weather and per-watch encounter checks in the route zone (default: destination). */
  weather: z.boolean().default(false),
  checks: z.object({
    watches: z.number().int().min(1).max(6),
    chance: z.number().int().min(1).max(20),
    die: z.number().int().refine(die => CHECK_DICE.some(value => value === die), "Unsupported die"),
  }).refine(check => check.chance <= check.die, "Chance must not exceed the die").optional(),
  zoneId: Id.optional(),
}));
const kindLabels = {
  en: { birth: "Birth", death: "Death", founding: "Founding", deadline: "Deadline", custom: "Event" },
  es: { birth: "Nacimiento", death: "Muerte", founding: "Fundación", deadline: "Fecha límite", custom: "Evento" },
} as const;
const ClockAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("adjust"), delta: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ action: z.literal("set"), filled: z.number().int().min(0).max(24) }),
  z.object({ action: z.literal("archive") }),
]).and(z.object({ version: Version }));
const NewClock = ClockState.omit({ filled: true }).extend({ id: Id });
const PageQuery = z.object({
  cursor: Id.optional(),
  limit: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(200)).default(50),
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
  const world = worldRepository(db);
  const datedRows = db.prepare(`
    SELECT id, type, name, json_extract(data, '$.dates') AS dates FROM entities
    WHERE campaign_id = ? AND deleted_at IS NULL AND type IN ('npc', 'faction', 'location', 'threat')
      AND json_array_length(json_extract(data, '$.dates')) > 0
    ORDER BY id
  `);
  const openSession = db.prepare(`SELECT id FROM sessions
    WHERE campaign_id = ? AND deleted_at IS NULL AND json_extract(data, '$.status') <> 'played'
    ORDER BY updated_at DESC LIMIT 1`).pluck();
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

  function datedEvents(campaignId: string) {
    return (datedRows.all(campaignId) as { id: string; type: string; name: string; dates: string }[]).flatMap(row => {
      const parsed = z.array(DatedEvent).safeParse(JSON.parse(row.dates));
      return parsed.success ? parsed.data.map(event => ({ ...event, entityId: row.id, entityName: row.name, entityType: row.type })) : [];
    });
  }
  /** Dated entity events in (before, after]; each advance announces a date once. */
  function reachedDates(campaignId: string, months: Months, before: string | null, after: string | null): ReachedDate[] {
    const from = parseWorldDate(before);
    const to = parseWorldDate(after);
    if (!from || !to) return [];
    return crossedDates(months, from, to, datedEvents(campaignId)).map(event => ({
      entityId: event.entityId, entityName: event.entityName, entityType: event.entityType, eventId: event.id,
      kind: event.kind, label: event.label, date: formatCalendarDate(months, event.date),
    }));
  }
  function reachedText(items: ReachedDate[], language: "en" | "es") {
    const labels = kindLabels[language];
    return (language === "es" ? "Fechas alcanzadas: " : "Dates reached: ") + items.map(item =>
      `${labels[item.kind as keyof typeof labels] ?? item.kind}${item.label ? " " + item.label : ""}, ${item.entityName} (${item.date})`,
    ).join("; ");
  }
  function travelRolls(campaignId: string, months: Months, start: string, minutes: number, zoneId: string,
    weather: boolean, checks: { watches: number; chance: number; die: number } | undefined, language: "en" | "es"): TravelRolls {
    const zone = world.entities.get(zoneId);
    if (!zone || zone.campaignId !== campaignId || zone.deletedAt !== null || zone.type !== "location") notFound();
    const { biome } = effectiveZone(zone, world.entities.get);
    const days = travelDays(minutes);
    const first = readDate(start, months);
    const dayDate = (day: number) => encodeDate(advanceDate(months, first, day - 1));
    const forecast = weather ? Array.from({ length: days }, (_, index) => {
      const date = advanceDate(months, first, index);
      const rolled = rollWeather({ biome, season: seasonOf(date.month, months.length), seed: campaignId + "|" + encodeDate(date) });
      return { date: dateLabel(months, encodeDate(date))!, condition: rolled.condition, temperature: rolled.temperature,
        text: weatherText(rolled, language) };
    }) : [];
    const rolls = checks ? rollWatches({ days, ...checks }, max => randomInt(1, max + 1)) : [];
    return {
      zoneId, weather: forecast,
      checks: checks ? { ...checks, total: rolls.length } : null,
      encounters: rolls.filter(check => check.encounter).map(({ day, watch, roll }) => ({
        day, watch, roll, label: dateLabel(months, dayDate(day)) + ", " + watchName(watch, checks!.watches, language),
      })),
    };
  }
  function travelText({ weather, checks, encounters }: TravelRolls, language: "en" | "es") {
    const spanish = language === "es";
    const parts = [];
    if (weather.length) {
      parts.push((spanish ? "Clima: " : "Weather: ") + weather.map(day => day.date + ": " + day.text).join("; "));
    }
    if (checks) {
      const header = spanish ? `Guardias (${checks.chance} en d${checks.die}, ${checks.total} tiradas)`
        : `Watch checks (${checks.chance} on d${checks.die}, ${checks.total} rolls)`;
      parts.push(header + ": " + (encounters.length
        ? (spanish ? encounters.length + (encounters.length === 1 ? " encuentro: " : " encuentros: ")
          : encounters.length + (encounters.length === 1 ? " encounter: " : " encounters: "))
          + encounters.map(item => item.label).join("; ")
        : spanish ? "sin encuentros" : "no encounters"));
    }
    return parts.join(". ");
  }
  app.get(path + "/calendar/dates", request => {
    const { campaignId } = parse(Scope, request.params);
    return db.transaction(() => {
      const current = campaign(campaignId);
      const months = settings(campaignId);
      if (!months) return { today: null, items: [] };
      const today = parseWorldDate(current.currentDate);
      const items = datedEvents(campaignId).flatMap(event => {
        const ordinal = dayOrdinal(months, event.date);
        return ordinal === null ? [] : [{ ...event, ordinal, dateLabel: formatCalendarDate(months, event.date) }];
      }).sort((a, b) => a.ordinal - b.ordinal);
      return { today: today && dayOrdinal(months, today), items };
    })();
  });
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
      const reached = months && kind !== "calendar_configured" ? reachedDates(campaignId, months, current.currentDate, currentDate) : [];
      if (kind === "calendar_configured") {
        events.save({ ...event, kind, detail: { before, after, previousMonths: oldMonths, months } }, true);
      } else if (input.action === "advance") {
        events.save({ ...event, kind: "date_advanced", detail: { before, after, days: input.days } }, true);
      } else {
        events.save({ ...event, kind: "date_set", detail: { before, after } }, true);
      }
      // Saved after the date change so the announcement is always the newest event.
      if (reached.length) {
        const sessionId = input.sessionId ?? openSession.get(campaignId) as string | undefined ?? null;
        let entryId: string | null = null;
        if (sessionId) {
          const journal = sessionJournal(db, campaignId, sessionId);
          entryId = newSyncFields().id;
          journal.write([...journal.log, { id: entryId, text: reachedText(reached, input.language), at: new Date().toISOString() }]);
        }
        events.save({ ...newSyncFields(), campaignId, entityId: null, clockId: null, worldDate: after,
          kind: "dates_reached", detail: { before, after, items: reached, sessionId, entryId } }, true);
      }
      return { ...calendarView(saved, months), ...(reached.length && { reached }) };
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
    const { version, clocks: selected, language, unit, map, weather, checks, zoneId, ...input } = parse(Activity, request.body);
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
      }
      const travel = input.activity === "travel" && (weather || checks)
        ? travelRolls(campaignId, months, oldDate, input.minutes, zoneId ?? input.destinationId, weather, checks, language)
        : undefined;
      const amount = input.minutes / (unit === "day" ? 1440 : 60);
      const duration = new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(amount);
      const text = [label + " (" + [input.activity === "travel" && input.pace, duration].filter(Boolean).join(", ") + ")", input.note, travel && travelText(travel, language)].filter(Boolean).join(". ");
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
      const reached = reachedDates(campaignId, months, oldDate, currentDate);
      const reachedEntry = reached.length
        ? { id: newSyncFields().id, text: reachedText(reached, language), at: entry.at } : undefined;
      events.save({ ...newSyncFields(), ...event, entityId: null, clockId: null, kind: "party_activity",
        detail: { ...input, before: dateLabel(months, oldDate), after, travel, ...(reached.length && { reached }),
          undo: { version: updated.version, date: oldDate, entryId: entry.id, clocks: undoClocks, map,
            ...(reachedEntry && { entryIds: [reachedEntry.id] }) },
        } }, true);
      journal.write([...journal.log, entry, ...(reachedEntry ? [reachedEntry] : [])]);
      return { ...calendarView(updated, months), ...(travel && { travel }), ...(reached.length && { reached }) };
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
      journal.write(journal.log.filter(entry => entry.id !== undo.entryId && !undo.entryIds?.includes(entry.id)));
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
