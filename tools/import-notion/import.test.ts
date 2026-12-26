import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../../apps/server/src/db/db.js";
import { worldRepository } from "../../apps/server/src/features/world/repository.js";
import { Mapping, planImport } from "./plan.js";
import { applyImport } from "./stage.js";

const regionId = "11111111111111111111111111111111";
const npcId = "22222222222222222222222222222222";
const region = `North ${regionId}`;
const journal = `${region}/Journal`;
const npc = `${journal}/Guide ${npcId}.md`;
const mapping = Mapping.parse({
  campaignKey: "synthetic",
  campaignName: "Synthetic Campaign",
  pages: {
    [regionId]: { type: "location", kind: "region" },
    [npcId]: { type: "npc" },
  },
});

describe("Notion export import", () => {
  let root: string;
  let db: ReturnType<typeof openDb>;
  async function write(path: string, contents: string) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, contents);
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "dmsp-notion-"));
    db = openDb(":memory:");
    await write(region + ".md", "# Northern Reach\n");
    await write(journal + ".md", [
      "# Journal",
      `[A guide](Journal/Guide%20${npcId}.md)`,
      `[Start](https://www.notion.so/North-${regionId})`,
      "[Missing](Missing.md)",
      "[Example](https://example.com/Example.md)",
      "![Image](Journal/Image.png)",
      "```md",
      `[Code](Journal/Guide%20${npcId}.md)`,
      "```",
      `\`[Inline](Journal/Guide%20${npcId}.md)\``,
    ].join("\n"));
    await write(npc, "# The Guide\n");
    await write("People.csv", "Name\nGuide\n");
  });

  afterEach(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });

  it("plans location ancestry and preserves document ancestry and resolvable links", async () => {
    const plan = await planImport(root, mapping);
    const [place, notes, guide] = plan.entities;
    expect(place).toMatchObject({ name: "Northern Reach", type: "location", data: { kind: "region" } });
    expect(notes).toMatchObject({ type: "document", parentId: place!.id });
    expect(guide).toMatchObject({ type: "npc", parentId: place!.id });
    expect(plan.hierarchy.get(guide!.id)).toBe(notes!.id);
    expect(guide!.body).toContain(`Parent page: @[Journal](entity:${notes!.id})`);
    expect(notes!.body).toContain(`@[A guide](entity:${guide!.id})`);
    expect(notes!.body).toContain(`@[Start](entity:${place!.id})`);
    expect(notes!.body).toContain("[Missing](Missing.md)");
    expect(notes!.body).toContain("[Example](https://example.com/Example.md)");
    expect(notes!.body).toContain("![Image](Journal/Image.png)");
    expect(notes!.body).toContain(`[Code](Journal/Guide%20${npcId}.md)`);
    expect(notes!.body).toContain(`\`[Inline](Journal/Guide%20${npcId}.md)\``);
    expect(plan).toMatchObject({ resolvedLinks: 2, unresolvedLinks: 1, csvFiles: 1 });
    expect(db.prepare("SELECT count(*) AS count FROM change_log").get()).toEqual({ count: 0 });
  });

  it("writes backlinks and sync changes once, preserving local edits on replay", async () => {
    const plan = await planImport(root, mapping);
    expect(applyImport(db, plan)).toEqual({ campaignCreated: true, inserted: 3, skipped: 0 });
    const repo = worldRepository(db);
    const notes = plan.entities[1]!;
    const guide = plan.entities[2]!;
    expect(repo.backlinks(plan.campaign.id, guide.id)).toMatchObject([{ entity: { id: notes.id }, labels: ["A guide"] }]);
    db.transaction(() => repo.entities.save({ ...guide, name: "Edited", version: 1 }, false))();
    await rename(join(root, npc), join(root, journal, `Renamed ${npcId}.md`));
    const replay = await planImport(root, mapping);
    expect(replay.entities[2]!.id).toBe(guide.id);
    expect(applyImport(db, replay)).toEqual({ campaignCreated: false, inserted: 0, skipped: 3 });
    expect(repo.entities.get(guide.id)?.name).toBe("Edited");
    expect(db.prepare("SELECT count(*) AS count FROM change_log").get()).toEqual({ count: 5 });
  });

  it("rolls back the entire import when an entity cannot be written", async () => {
    const plan = await planImport(root, mapping);
    plan.entities[2]!.parentId = "33333333-3333-4333-a333-333333333333";
    expect(() => applyImport(db, plan)).toThrow("mapped parent");
    const repo = worldRepository(db);
    expect(repo.campaigns.get(plan.campaign.id)).toBeUndefined();
    expect(repo.entities.list([], [])).toEqual([]);
    expect(db.prepare("SELECT count(*) AS count FROM change_log").get()).toEqual({ count: 0 });
  });

  it("rejects duplicate IDs and stale mapping overrides before importing", async () => {
    const stale = { ...mapping, pages: { "Absent.md": { type: "npc" as const } } };
    await expect(planImport(root, stale)).rejects.toThrow("mapping key");
    await write(`Duplicate ${npcId}.md`, "# Duplicate\n");
    await expect(planImport(root, mapping)).rejects.toThrow("Duplicate Notion page ID");
  });
});
