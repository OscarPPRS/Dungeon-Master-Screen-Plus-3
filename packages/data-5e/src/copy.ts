import { object, objects } from "./json.js";
import type { JsonObject } from "./json.js";

const entryFields = [
  "trait", "action", "bonus", "reaction", "legendary", "mythic", "variant",
  "spellcasting", "actionHeader", "legendaryHeader", "mythicHeader",
];
const sourceFields = [
  "page", "srd", "basicRules", "srd52", "basicRules2024", "otherSources",
  "additionalSources", "referenceSources", "reprintedAs", "hasFluff", "hasFluffImages",
  "legendaryGroup", "variant", "tokenUrl", "hasToken",
];

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value === undefined ? [] : [value];
}

function nameOf(value: unknown): unknown {
  return object(value)?.name ?? value;
}

function arrayIndex(entries: unknown[], selector: unknown): number {
  const criteria = object(selector);
  if (typeof criteria?.index === "number") return criteria.index;
  if (typeof criteria?.regex === "string") {
    const pattern = new RegExp(criteria.regex, typeof criteria.flags === "string" ? criteria.flags : "");
    return entries.findIndex((entry) => {
      pattern.lastIndex = 0;
      return pattern.test(String(nameOf(entry)));
    });
  }
  return entries.findIndex((entry) => nameOf(entry) === selector);
}

function replaceText(value: unknown, pattern: RegExp, replacement: string, props: unknown[]): unknown {
  if (typeof value === "string") return value.replace(pattern, replacement);
  if (Array.isArray(value)) return value.map((entry) => replaceText(entry, pattern, replacement, props));
  const entry = object(value);
  if (!entry) return value;
  return Object.fromEntries(Object.entries(entry).map(([key, child]) => [
    key, props.includes(key) ? replaceText(child, pattern, replacement, props) : child,
  ]));
}

function applyMod(target: JsonObject, key: string, operation: unknown, report: (issue: string) => void): void {
  if (operation === "remove") {
    delete target[key];
    return;
  }
  const op = object(operation);
  if (!op) {
    report("invalid operation");
    return;
  }
  if (op.mode === "replaceTxt" && typeof op.replace === "string") {
    const flags = new Set("g" + (typeof op.flags === "string" ? op.flags : ""));
    const pattern = new RegExp(op.replace, [...flags].join(""));
    if (Object.hasOwn(target, key)) {
      target[key] = replaceText(target[key], pattern, String(op.with ?? ""),
        asList(op.props ?? ["entries", "entry", "headerEntries", "footerEntries"]));
    }
    return;
  }
  if (op.mode === "setProp" && typeof op.prop === "string") {
    const path = (key === "_" ? op.prop : key + "." + op.prop).split(".");
    if (path.some((part) => ["__proto__", "constructor", "prototype"].includes(part))) {
      report("invalid setProp path");
      return;
    }
    let node = target;
    for (const part of path.slice(0, -1)) {
      const next = Object.hasOwn(node, part) ? object(node[part]) : undefined;
      node[part] = next ?? {};
      node = node[part] as JsonObject;
    }
    node[path.at(-1)!] = structuredClone(op.value);
    return;
  }

  const entries = Array.isArray(target[key]) ? target[key] as unknown[] : [];
  const items = asList(structuredClone(op.items));
  switch (op.mode) {
    case "prependArr": target[key] = [...items, ...entries]; break;
    case "appendArr": target[key] = [...entries, ...items]; break;
    case "appendIfNotExistsArr": {
      const unique = new Map(entries.map((entry) => [JSON.stringify(entry), entry]));
      for (const item of items) unique.set(JSON.stringify(item), item);
      target[key] = [...unique.values()];
      break;
    }
    case "insertArr":
      entries.splice(typeof op.index === "number" ? op.index : entries.length, 0, ...items);
      target[key] = entries;
      break;
    case "replaceArr":
    case "replaceOrAppendArr": {
      const index = arrayIndex(entries, op.replace);
      if (index >= 0 && index < entries.length) {
        entries.splice(index, 1, ...items);
      } else if (op.mode === "replaceOrAppendArr") {
        entries.push(...items);
      } else {
        report("replaceArr target missing");
        break;
      }
      target[key] = entries;
      break;
    }
    case "removeArr":
      if (Object.hasOwn(target, key)) {
        const names = asList(op.names);
        const values = asList(op.items).map((item) => JSON.stringify(item));
        target[key] = entries.filter((entry) => !names.includes(nameOf(entry)) && !values.includes(JSON.stringify(entry)));
      }
      break;
    default: report(String(op.mode ?? "unknown mode"));
  }
}

function applyMods(target: JsonObject, mods: unknown, report: (issue: string) => void): void {
  for (const [field, operations] of Object.entries(object(mods) ?? {})) {
    for (const op of asList(operations)) {
      for (const key of field === "*" ? entryFields : [field]) {
        try {
          applyMod(target, key, op, report);
        } catch {
          report("invalid " + String(object(op)?.mode ?? "operation"));
        }
      }
    }
  }
}

function copyKey(data: JsonObject): string {
  return JSON.stringify([String(data.name ?? "").toLowerCase(), String(data.source ?? "").toUpperCase()]);
}

export function creatureResolver(
  monsters: JsonObject[],
  templates: JsonObject[],
  allowedSources: ReadonlySet<string>,
  report: (issue: string) => void,
): (raw: JsonObject) => JsonObject | undefined {
  const allowed = (record: JsonObject) => allowedSources.has(String(record.source).toUpperCase());
  const byRef = new Map<string, JsonObject>();
  for (const monster of monsters) {
    if (!byRef.has(copyKey(monster))) byRef.set(copyKey(monster), monster);
  }
  const byTemplate = new Map(templates.map((template) => [copyKey(template), template]));
  const cache = new Map<JsonObject, JsonObject | undefined>();
  const resolving = new Set<JsonObject>();
  function resolve(raw: JsonObject): JsonObject | undefined {
    const copy = object(raw._copy);
    if (!copy) return raw;
    if (cache.has(raw)) return cache.get(raw);
    if (resolving.has(raw)) {
      report("cyclic base");
      return undefined;
    }
    resolving.add(raw);
    const parent = byRef.get(copyKey(copy));
    const base = parent && allowed(parent) ? resolve(parent) : undefined;
    resolving.delete(raw);
    if (!base) {
      report(parent && !allowed(parent) ? "excluded base source" : "unresolved base");
      cache.set(raw, undefined);
      return undefined;
    }

    const effective = structuredClone(base);
    const preserve = object(copy._preserve);
    for (const key of sourceFields) {
      if (!preserve?.["*"] && !preserve?.[key]) delete effective[key];
    }
    for (const [key, value] of Object.entries(structuredClone(raw))) {
      if (key === "_copy") continue;
      if (value === null) delete effective[key];
      else effective[key] = value;
    }
    const applications: JsonObject[] = [];
    for (const reference of objects(copy._templates)) {
      const template = byTemplate.get(copyKey(reference));
      const apply = template && allowed(template) ? object(template.apply) : undefined;
      if (apply) applications.push(apply);
      else report("missing or excluded template");
    }
    applyMods(effective, copy._mod, report);
    for (const apply of applications) {
      for (const [key, value] of Object.entries(object(apply._root) ?? {})) {
        if (!Object.hasOwn(raw, key)) effective[key] = structuredClone(value);
      }
      applyMods(effective, apply._mod, report);
    }
    cache.set(raw, effective);
    return effective;
  }
  return resolve;
}
