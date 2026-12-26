import type { APIRequestContext, Request } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { API_BASE, newSyncFields, type Campaign, type Entity, type MapAsset } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

function png(width: number, height: number) {
  function chunk(type: string, data: Buffer) {
    const bytes = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(bytes));
    return Buffer.concat([length, bytes, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(height * (1 + width * 3)))), chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function seed(request: APIRequestContext, name: string) {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name }, 201);
  const scope = `/campaigns/${campaign.id}`;
  const asset = async (width: number) => {
    const upload = await request.post(API_BASE + scope + "/assets", {
      multipart: { id: randomUUID(), file: { name: "map.png", buffer: png(width, 250), mimeType: "image/png" } },
    });
    expect(upload.status(), await upload.text()).toBe(201);
    return await upload.json() as MapAsset;
  };
  const map = async (mapName: string, sort: number, versions: Array<[string, number, MapAsset]>) => {
    const record = newSyncFields();
    await send(scope + "/maps", "POST", { ...record, campaignId: campaign.id, name: mapName, sort }, 201);
    for (const [versionName, versionSort, image] of versions) {
      await send(scope + "/maps/" + record.id + "/versions", "POST", {
        ...newSyncFields(), campaignId: campaign.id, mapId: record.id, name: versionName, sort: versionSort,
        assetId: image.id, width: image.width, height: image.height,
      }, 201);
    }
    return record.id;
  };
  return { send, campaign, scope, asset, map };
}

test("campaign home shows the first map by order without 400 responses", async ({ page, request }) => {
  const { campaign, asset, map } = await seed(request, "Cover test campaign");
  const empty = await seed(request, "Empty cover campaign");
  const [first, second, other] = await Promise.all([asset(400), asset(320), asset(200)]);
  await map("Later sea", 5, [["Only", 0, other!]]);
  await map("Harbour", 1, [["Dusk", 2, second!], ["Dawn", 0, first!]]);
  const failures: string[] = [];
  page.on("response", response => {
    if (response.url().includes("/maps") && response.status() >= 400) failures.push(response.status() + " " + response.url());
  });
  const coverRequests: Request[] = [];
  page.on("request", item => { if (item.url().includes("/maps")) coverRequests.push(item); });

  await page.goto(`/manage?campaign=${campaign.id}`);
  const cover = page.locator(".campaign-cover");
  await expect(cover.locator("img")).toBeVisible();
  await expect(cover.locator("img")).toHaveAttribute("src", new RegExp(first!.id));
  expect(coverRequests.map(item => new URL(item.url()).pathname)).toEqual([API_BASE + `/campaigns/${campaign.id}/maps/cover`]);

  await page.goto(`/manage?campaign=${empty.campaign.id}`);
  await expect(page.getByRole("heading", { name: empty.campaign.name })).toBeVisible();
  await expect.poll(() => coverRequests.length).toBe(2);
  await expect(page.locator(".campaign-cover")).toHaveCount(0);
  expect(failures).toEqual([]);
});

test("Atlas shows the image before slow pins and paints pins from summaries", async ({ page, request }) => {
  const { send, campaign, scope, asset, map } = await seed(request, "Slow pins campaign");
  const image = await asset(400);
  const mapId = await map("Docks", 0, [["Day", 0, image]]);
  const shop = await send<Entity>(scope + "/entities", "POST", { name: "Tide Market", type: "shop", data: { businessType: "market" } }, 201);
  const markers = scope + "/maps/" + mapId + "/markers";
  for (const marker of [{ label: "", kind: "entity", entityId: shop.id, x: 0.3 }, { label: "Crane", kind: "note", x: 0.7 }]) {
    await send(markers, "POST", { ...newSyncFields(), campaignId: campaign.id, mapId, y: 0.5, ...marker }, 201);
  }
  const entityReads: string[] = [];
  page.on("request", item => {
    if (item.method() === "GET" && /\/entities\/[0-9a-f-]{36}$/.test(new URL(item.url()).pathname)) entityReads.push(item.url());
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/markers(\?|$)/, async route => {
    await held;
    await route.continue();
  });

  await page.goto(`/table/map?campaign=${campaign.id}`);
  const canvas = page.getByRole("region", { name: "Interactive campaign map" });
  await expect.poll(() => canvas.locator(".leaflet-image-layer").evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(400);
  await expect(canvas.locator("[data-marker-id]")).toHaveCount(0);
  // Without the pins the party could be placed twice, so the tools wait for them.
  await expect(page.getByRole("button", { name: "Move party" })).toBeDisabled();
  release();
  await expect(canvas.getByLabel("Tide Market", { exact: true })).toBeVisible();
  await expect(canvas.getByLabel("Crane", { exact: true })).toBeVisible();
  expect(entityReads).toEqual([]);

  // The linked entry still loads in full when its pin opens.
  await canvas.getByLabel("Tide Market", { exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Tide Market" }).last()).toBeVisible();
  expect(entityReads).toHaveLength(1);
});

test("Atlas keeps the other pin nodes while one pin moves", async ({ page, request }) => {
  const { send, campaign, asset, map, scope } = await seed(request, "Stable pins campaign");
  const image = await asset(400);
  const mapId = await map("Fields", 0, [["Day", 0, image]]);
  for (const [label, x] of [["West", 0.2], ["East", 0.8]] as const) {
    await send(scope + "/maps/" + mapId + "/markers", "POST", {
      ...newSyncFields(), campaignId: campaign.id, mapId, kind: "note", label, x, y: 0.5,
    }, 201);
  }
  await page.goto(`/manage/map?campaign=${campaign.id}`);
  const canvas = page.getByRole("region", { name: "Interactive campaign map" });
  const west = canvas.getByLabel("West", { exact: true });
  const east = canvas.getByLabel("East", { exact: true });
  await expect(east).toBeVisible();
  const eastNode = await east.elementHandle();
  const westNode = await west.elementHandle();

  await page.getByRole("button", { name: "Move markers" }).click();
  await expect(page.getByRole("button", { name: "Move markers" })).toHaveAttribute("aria-pressed", "true");
  expect(await eastNode!.evaluate(node => node.isConnected)).toBe(true);
  expect(await westNode!.evaluate(node => node.isConnected)).toBe(true);

  const box = (await west.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await send<{ items: Array<{ label: string; x: number }> }>(scope + "/maps/" + mapId + "/markers"))
    .items.find(marker => marker.label === "West")!.x).toBeGreaterThan(0.2);
  await expect(west).toBeVisible();
  expect(await eastNode!.evaluate(node => node.isConnected)).toBe(true);
  // The moved pin itself is updated in place, and undo moves the same node back.
  const x = async () => (await west.boundingBox())!.x;
  await expect.poll(x).toBeGreaterThan(box.x + 20);
  expect(await westNode!.evaluate(node => node.isConnected)).toBe(true);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => Math.abs(await x() - box.x)).toBeLessThan(2);
  expect(await westNode!.evaluate(node => node.isConnected)).toBe(true);

  // Zooming keeps the focused pin.
  await east.focus();
  await page.evaluate(() => (document.querySelector(".atlas-controls button") as HTMLElement).click());
  await expect(east).toBeFocused();
  await page.goto(page.url() + "&pins=linked");
  await expect(page.getByRole("button", { name: "Move markers" })).toBeEnabled();
  await expect(canvas.locator(".leaflet-image-layer")).toBeVisible();
  await expect(canvas.locator("[data-marker-id]")).toHaveCount(0);
});

test("Atlas retries failed pins without reloading the image and still measures", async ({ page, request }) => {
  const { send, campaign, asset, map, scope } = await seed(request, "Failed pins campaign");
  const mapId = await map("Marsh", 0, [["Day", 0, await asset(400)]]);
  await send(scope + "/maps/" + mapId + "/markers", "POST", {
    ...newSyncFields(), campaignId: campaign.id, mapId, kind: "note", label: "Ferry", x: 0.5, y: 0.5,
  }, 201);
  await page.route(/\/markers(\?|$)/, route => route.abort());
  await page.goto(`/manage/map?campaign=${campaign.id}`);
  const canvas = page.getByRole("region", { name: "Interactive campaign map" });
  const image = canvas.locator(".leaflet-image-layer");
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBe(400);
  await expect(page.getByRole("button", { name: "Add marker" })).toBeDisabled();
  await page.getByRole("button", { name: "Measure" }).click();
  const box = (await image.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(canvas.locator(".atlas-route-point")).toHaveCount(1);
  await page.getByRole("button", { name: "Measure" }).click();
  const node = await image.elementHandle();
  await page.unroute(/\/markers(\?|$)/);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(canvas.getByLabel("Ferry", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add marker" })).toBeEnabled();
  expect(await node!.evaluate(element => element.isConnected)).toBe(true);
});

test("uploads work through the app and a form on another site is rejected", async ({ page, request, origin }) => {
  const { send, campaign, map, scope } = await seed(request, "Upload campaign");
  await map("Reef", 0, []);
  await page.goto(`/manage/map?campaign=${campaign.id}`);
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await page.locator(".atlas-dropzone input").setInputFiles({ name: "reef.png", buffer: png(400, 250), mimeType: "image/png" });
  await page.getByRole("complementary").getByRole("button", { name: "Upload version" }).click();
  await expect(page.locator(".leaflet-image-layer")).toBeVisible();

  await page.route("https://elsewhere.example/", route => route.fulfill({
    contentType: "text/html",
    body: `<form method="post" enctype="multipart/form-data" action="${origin}${API_BASE}${scope}/assets/cleanup"><button>Send</button></form>`,
  }));
  await page.goto("https://elsewhere.example/");
  const answer = page.waitForResponse(/\/assets\/cleanup$/);
  await page.getByRole("button", { name: "Send" }).click();
  expect((await answer).status()).toBe(403);
  expect((await send<{ items: unknown[] }>(scope + "/maps")).items).toHaveLength(1);
});
