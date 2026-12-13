import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { Campaign, Entity, EntityType, LocationKind, formatMention, newSyncFields } from "@dmsp/shared";
import { z } from "zod";

const notionIdPattern = /(?:^|[ -])([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

function notionId(stem: string) {
  return notionIdPattern.exec(stem)?.[1]?.replaceAll("-", "").toLowerCase();
}

function stableId(...parts: string[]) {
  const hash = createHash("sha256").update(JSON.stringify(["dmsp/notion/v1", ...parts])).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export const Mapping = z.object({
  campaignKey: z.string().trim().min(1),
  campaignName: z.string().trim().min(1),
  pages: z.record(z.string(), z.union([
    z.object({ type: z.literal("location"), kind: LocationKind }),
    z.object({ type: EntityType.exclude(["location", "shop"]) }),
    z.object({ type: z.literal("shop"), businessType: z.string() }),
  ])).default({}),
}).strict();
export type Mapping = z.infer<typeof Mapping>;

type Page = { path: string; id: string; name: string; body: string };

async function* exportFiles(root: string, dir = ""): AsyncGenerator<string> {
  const entries = await readdir(join(root, dir), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name))) {
    const path = posix.join(dir, entry.name);
    if (entry.isDirectory()) yield* exportFiles(root, path);
    if (entry.isFile()) yield path;
  }
}

function decode(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function linkTarget(href: string, page: Page, byPath: Map<string, Page>, byNotionId: Map<string, Page>) {
  const location = href.split(/[?#]/, 1)[0]!;
  if (!location) return { internal: false };
  if (/^(?:[\w+.-]+:|\/\/)/.test(location)) {
    const url = URL.canParse(href, "https://notion.so") ? new URL(href, "https://notion.so") : null;
    if (!url || !["https:", "http:"].includes(url.protocol) || !/(^|\.)notion\.(so|site)$/i.test(url.hostname)) {
      return { internal: false };
    }
    return { internal: true, page: byNotionId.get(notionId(decode(posix.basename(url.pathname))) ?? "") };
  }

  const path = decode(location);
  const relative = posix.normalize(posix.join(posix.dirname(page.path), path));
  const rooted = path.startsWith("/") ? byPath.get(posix.normalize(path).slice(1)) : byPath.get(relative);
  const isPage = /\.md$/i.test(path);
  const id = isPage ? notionId(posix.basename(path, posix.extname(path))) : undefined;
  return { internal: Boolean(rooted || isPage), page: rooted ?? byNotionId.get(id ?? "") };
}

// Standard inline links produced by Notion. Keep images, code and unresolved links byte-for-byte.
function rewriteLinks(body: string, replace: (label: string, href: string, original: string) => string) {
  let fence: string | undefined;
  return body.split(/(?<=\n)/).map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)/.exec(line);
    if (fence) {
      if (marker && marker[1]!.startsWith(fence) && !marker[2]!.trim()) fence = undefined;
      return line;
    }
    if (marker) {
      fence = marker[1]!;
      return line;
    }
    if (/^(?: {4}|\t)/.test(line)) return line;
    return line.replace(/(`+).*?\1(?!`)|\\[\[!]|(?:!|@)?\[((?:\\.|[^\]\\])+)\]\(<?([^\s<>()]+)>?(?: +"[^"]*")?\)/g,
      (original, _ticks: string | undefined, label: string | undefined, href: string | undefined) => {
        if (!label || !href || !original.startsWith("[")) return original;
        return replace(label, href, original);
      });
  }).join("");
}

export async function planImport(root: string, mapping: Mapping, now = new Date()) {
  const campaign = Campaign.parse({
    ...newSyncFields(now),
    id: stableId(mapping.campaignKey),
    name: mapping.campaignName,
  });
  const byPath = new Map<string, Page>();
  const byStem = new Map<string, Page>();
  const byNotionId = new Map<string, Page>();
  let csvFiles = 0;
  for await (const path of exportFiles(root)) {
    const extension = posix.extname(path);
    if (extension.toLowerCase() === ".csv") csvFiles++;
    if (extension.toLowerCase() !== ".md") continue;
    const stem = posix.basename(path, extension);
    const sourceId = notionId(stem);
    if (sourceId && byNotionId.has(sourceId)) throw new Error("Duplicate Notion page ID in export.");
    const body = await readFile(join(root, path), "utf8");
    const name = /^\uFEFF?\s*#\s+([^\r\n]+)/.exec(body)?.[1]?.trim()
      || stem.replace(notionIdPattern, "").trim() || "Untitled";
    const id = stableId(mapping.campaignKey, sourceId ? `id:${sourceId}` : `path:${path}`);
    const page = { path, id, name, body };
    byPath.set(path, page);
    const stemPath = path.slice(0, -extension.length);
    if (byStem.has(stemPath)) throw new Error("Ambiguous Markdown page filename in export.");
    byStem.set(stemPath, page);
    if (sourceId) byNotionId.set(sourceId, page);
  }
  if (!byPath.size) throw new Error("No Markdown pages found in the extracted export.");

  const rules = new Map<Page, Mapping["pages"][string]>();
  for (const [key, rule] of Object.entries(mapping.pages)) {
    const page = byPath.get(key) ?? byNotionId.get(notionId(key) ?? "");
    if (!page || rules.has(page)) throw new Error("A mapping key matches no page or repeats a mapped page.");
    rules.set(page, rule);
  }

  function* ancestors(page: Page) {
    for (let dir = posix.dirname(page.path); dir !== "."; dir = posix.dirname(dir)) {
      const parent = byStem.get(dir) ?? byNotionId.get(notionId(posix.basename(dir)) ?? "");
      // Only accept a sibling page file as the owner of the content directory.
      if (parent && posix.dirname(parent.path) === posix.dirname(dir)) yield parent;
    }
  }

  let resolvedLinks = 0;
  let unresolvedLinks = 0;
  const entities: Entity[] = [];
  const hierarchy = new Map<string, string>();
  // Shallower paths come first so parent rows exist when children are inserted.
  const pages = [...byPath.values()].sort((a, b) => a.path.split("/").length - b.path.split("/").length);
  for (const page of pages) {
    const parents = [...ancestors(page)];
    const direct = parents[0];
    const location = parents.find((parent) => rules.get(parent)?.type === "location");
    if (direct) hierarchy.set(page.id, direct.id);

    let body = rewriteLinks(page.body, (label, href, original) => {
      const target = linkTarget(href, page, byPath, byNotionId);
      if (target.page && !href.includes("#")) {
        resolvedLinks++;
        return formatMention(label.replace(/\\([\\[\]])/g, "$1"), { kind: "entity", id: target.page.id });
      }
      if (target.internal) unresolvedLinks++;
      return original;
    });
    if (direct && direct !== location) {
      body = body.trimEnd() + "\n\nParent page: " + formatMention(direct.name, { kind: "entity", id: direct.id }) + "\n";
    }

    const rule = rules.get(page);
    entities.push(Entity.parse({
      ...newSyncFields(now),
      id: page.id,
      campaignId: campaign.id,
      name: page.name,
      body,
      parentId: location?.id ?? null,
      type: rule?.type ?? "document",
      data: rule ?? {},
    }));
  }
  return { campaign, entities, hierarchy, resolvedLinks, unresolvedLinks, csvFiles };
}

export type ImportPlan = Awaited<ReturnType<typeof planImport>>;
