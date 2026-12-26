import type { APIRequestContext, Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { API_BASE, newSyncFields, type Campaign, type Entity, type MapAsset } from "@dmsp/shared";
import { api, expect, test } from "./harness.js";

function mapImage(width = 400, height = 250) {
  function chunk(type: string, data: Buffer) {
    const bytes = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(bytes));
    return Buffer.concat([length, bytes, checksum]);
  }
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc(height * (1 + width * 3)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

test("campaign selection isolates World and rejects foreign records over HTTP", async ({ page, request }) => {
  const send = api(request);
  const north = await send<Campaign>("/campaigns", "POST", { name: "North test campaign" }, 201);
  const south = await send<Campaign>("/campaigns", "POST", { name: "South test campaign" }, 201);
  const create = (campaign: Campaign, name: string) => send<Entity>(`/campaigns/${campaign.id}/entities`, "POST", {
    name, type: "location", data: { kind: "landmark" },
  }, 201);
  const tower = await create(north, "North watchtower");
  await create(south, "South watchtower");

  for (const [campaign, visible, absent] of [
    [north, tower.name, "South watchtower"],
    [south, "South watchtower", tower.name],
  ] as const) {
    await page.goto("/manage/campaigns");
    const row = page.getByRole("listitem").filter({ hasText: campaign.name });
    await row.getByRole("link", { name: campaign.name }).click();
    await expect(page.getByText(visible, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(absent, { exact: true })).toHaveCount(0);
  }

  const foreign = `/campaigns/${south.id}/entities/${tower.id}`;
  await send(foreign, "GET", undefined, 404);
  await send(foreign, "PUT", { ...tower, name: "Foreign edit" }, 404);
  const unchanged = await send<Entity>(`/campaigns/${north.id}/entities/${tower.id}`);
  expect(unchanged).toEqual(tower);
});

async function seedMap(request: APIRequestContext, campaignName: string) {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: campaignName }, 201);
  const scope = `/campaigns/${campaign.id}`;
  const shop = await send<Entity>(scope + "/entities", "POST", {
    name: "Brass Lantern Armory", type: "shop", body: "Ask for the **copper key**.",
    data: {
      businessType: "armory",
      inventory: [{ name: "Longsword", ref: "item/longsword|phb", priceCp: 1500, quantity: 2 }],
    },
  }, 201);
  const map = newSyncFields();
  const path = scope + "/maps/" + map.id;
  await send(scope + "/maps", "POST", { ...map, campaignId: campaign.id, name: "Lantern district" }, 201);
  const upload = await request.post(API_BASE + scope + "/assets", {
    multipart: {
      id: randomUUID(),
      file: { name: "district.png", buffer: mapImage(), mimeType: "image/png" },
    },
  });
  expect(upload.status(), await upload.text()).toBe(201);
  const asset: MapAsset = await upload.json();
  const common = { campaignId: campaign.id, mapId: map.id };
  const morning = newSyncFields();
  const evening = newSyncFields();
  const versions = [[morning, "Morning", 0], [evening, "Evening", 1]] as const;
  for (const [fields, name, sort] of versions) {
    await send(path + "/versions", "POST", {
      ...fields, ...common, name, sort, assetId: asset.id, width: asset.width, height: asset.height,
    }, 201);
  }
  const markers = [
    { label: "Armory pin", kind: "entity", entityId: shop.id, x: 0.3 },
    { label: "Morning patrol", mapVersionId: morning.id, x: 0.5 },
    { label: "Evening patrol", mapVersionId: evening.id, x: 0.6 },
    { label: "Hidden cache", hidden: true, x: 0.7 },
  ];
  for (const marker of markers) {
    await send(path + "/markers", "POST", {
      ...newSyncFields(), ...common, kind: "note", y: 0.5, ...marker,
    }, 201);
  }

  return { campaign, shop, mapId: map.id, morning: { ...morning, name: "Morning" }, evening: { ...evening, name: "Evening" } };
}

for (const viewport of [{ width: 1200, height: 750 }, { width: 768, height: 1024 }]) {
  test(`Atlas preserves the map and returns focus at ${viewport.width}?${viewport.height}`, async ({ page, request }) => {
    await page.setViewportSize(viewport);
    const { campaign, shop, morning, evening } = await seedMap(request, "Map test campaign");
    await page.goto(`/table/map?campaign=${campaign.id}`);
    const version = (name: string) => page.getByRole("group", { name: "Image version" }).getByRole("button", { name, exact: true });
    const canvas = page.getByRole("region", { name: "Interactive campaign map" });
    const pin = (name: string) => canvas.getByLabel(name, { exact: true });
    await expect(version(morning.name)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => canvas.locator(".leaflet-image-layer").evaluate(
      image => (image as HTMLImageElement).naturalWidth,
    )).toBe(400);
    await expect(pin("Morning patrol")).toBeVisible();
    await expect(pin("Armory pin")).toBeVisible();
    await expect(pin("Evening patrol")).toHaveCount(0);
    await expect(pin("Hidden cache")).toHaveCount(0);

    await version(evening.name).tap();
    await expect(pin("Evening patrol")).toBeVisible();
    await expect(pin("Morning patrol")).toHaveCount(0);
    await expect(pin("Hidden cache")).toHaveCount(0);
    const armory = pin("Armory pin");
    const frame = async () => canvas.locator(".leaflet-image-layer").evaluate(image => {
      const rect = image.getBoundingClientRect();
      const canvasRect = image.closest(".map-canvas")!.getBoundingClientRect();
      return [rect.x - canvasRect.x, rect.y - canvasRect.y, rect.width, rect.height].map(Math.round);
    });
    const image = await canvas.locator(".leaflet-image-layer").elementHandle();
    const fitted = await frame();
    await canvas.getByRole("button", { name: "Zoom in" }).tap();
    await expect.poll(async () => (await frame())[2]).toBeGreaterThan(fitted[2]!);
    const zoomed = await frame();
    await canvas.press("ArrowRight");
    await expect.poll(async () => (await frame())[0]).not.toBe(zoomed[0]);
    await expect(canvas.locator(".leaflet-pan-anim")).toHaveCount(0);
    const panned = await frame();

    if (viewport.width > viewport.height) await armory.tap();
    else await armory.press("Space");
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("heading", { name: "Armory pin" })).toBeFocused();
    expect(await panel.evaluate(dialog => dialog.matches(":modal"))).toBe(viewport.height > viewport.width);
    if (viewport.width > viewport.height) {
      expect((await panel.boundingBox())!.x).toBeGreaterThan((await canvas.boundingBox())!.x);
    }
    await expect(page.getByRole("heading", { name: shop.name })).toBeVisible();
    await expect(page.getByText("copper key", { exact: true })).toBeVisible();
    const stock = page.getByRole("row").filter({ hasText: "Longsword" });
    await expect(stock.getByRole("cell", { name: "15 gp" })).toBeVisible();
    await expect(stock.getByRole("cell", { name: "2", exact: true })).toBeVisible();
    const item = stock.getByRole("link", { name: "Longsword" });
    if (viewport.width > viewport.height) await item.tap();
    else await item.press("Enter");
    await expect(panel.getByRole("heading", { name: "Longsword", exact: true }).first()).toBeFocused();
    await expect(page).toHaveURL(new RegExp("/table/map"));
    await expect(panel.locator(".r5e-book")).toBeVisible();

    if (viewport.width > viewport.height) await panel.getByRole("button", { name: "Back to Armory pin" }).tap();
    else await page.keyboard.press("Escape");
    await expect(item).toBeFocused();
    if (viewport.width > viewport.height) await panel.getByRole("button", { name: "Back to map" }).tap();
    else await page.keyboard.press("Escape");
    await expect(armory).toBeFocused();
    await expect(panel).toHaveCount(0);
    await expect(version(evening.name)).toHaveAttribute("aria-pressed", "true");
    await expect.poll(frame).toEqual(panned);
    expect(await image!.evaluate(element => element.isConnected)).toBe(true);

    if (viewport.height > viewport.width) {
      await armory.tap();
      await expect(panel.getByRole("heading", { name: "Armory pin" })).toBeFocused();
      await panel.getByRole("button", { name: "Back to map" }).tap();
      await expect(armory).toBeFocused();
    }

  });
}

test("Atlas resizes by touch and keyboard and remembers the size per mode", async ({ page, request, context }) => {
  const { campaign } = await seedMap(request, "Resizable Atlas");
  const panel = page.getByRole("dialog");
  const widthHandle = panel.getByRole("button", { name: /^Resize panel width/ });
  const heightHandle = panel.getByRole("button", { name: /^Resize panel height/ });
  const width = () => panel.evaluate(element => (element as HTMLElement).offsetWidth);
  const height = () => panel.evaluate(element => (element as HTMLElement).offsetHeight);
  const close = () => panel.getByRole("button", { name: "Back to map" }).click();
  const open = () => page.getByRole("region", { name: "Interactive campaign map" })
    .getByLabel("Armory pin", { exact: true }).click();

  await page.goto(`/table/map?campaign=${campaign.id}`);
  await open();
  await expect(panel.getByText("copper key", { exact: true })).toBeVisible();
  await widthHandle.click({ trial: true });
  const originalWidth = await width();
  const rect = (await widthHandle.boundingBox())!;
  expect(rect.width).toBeGreaterThanOrEqual(44);
  expect(rect.height).toBeGreaterThanOrEqual(44);
  const touch = await context.newCDPSession(page);
  const x = Math.round(rect.x + rect.width / 2);
  const y = Math.round(rect.y + rect.height / 2);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 80, y }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await touch.detach();
  await expect.poll(width).toBe(originalWidth + 80);

  const originalHeight = await height();
  await heightHandle.press("ArrowUp");
  await expect.poll(height).toBe(originalHeight - 16);
  await close();
  await open();
  await expect.poll(width).toBe(originalWidth + 80);
  await expect.poll(height).toBe(originalHeight - 16);
  await expect(panel.getByText("copper key", { exact: true })).toBeVisible();
  await heightHandle.press("Enter");
  await expect.poll(height).toBe(originalHeight);
  await widthHandle.click({ trial: true });
  const tap = (await widthHandle.boundingBox())!;
  await page.touchscreen.tap(tap.x + tap.width / 2, tap.y + tap.height / 2);
  await page.touchscreen.tap(tap.x + tap.width / 2, tap.y + tap.height / 2);
  await expect.poll(width).toBe(originalWidth);
  await widthHandle.press("ArrowLeft");
  await expect.poll(width).toBe(originalWidth + 16);

  await page.goto(`/manage/map?campaign=${campaign.id}`);
  await open();
  await expect(widthHandle).toBeVisible();
  await expect(panel).not.toHaveAttribute("style", /--sheet-width/);
  const manageWidth = await width();
  await widthHandle.press("ArrowLeft");
  await expect.poll(width).toBe(manageWidth + 16);
  await widthHandle.dblclick();
  await expect.poll(width).toBe(manageWidth);
});

test("Reference opens a directly linked item and keeps search available", async ({ page }) => {
  await page.goto("/table/reference?ref=item%2Flongsword%7Cphb");
  await expect(page.getByRole("heading", { name: "Longsword", exact: true })).toBeVisible();

  await page.getByRole("searchbox", { name: "Search the books" }).fill("hobgoblin");
  await page.getByRole("button", { name: "Creatures", exact: true }).tap();
  const results = page.getByRole("region", { name: "Search results" });
  await results.getByRole("button", { name: /^Hobgoblin/ }).tap();
  await expect(page.getByRole("heading", { name: "Hobgoblin", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Book record" }).getByRole("heading", { name: "Actions", exact: true })).toBeVisible();
});



test("map image alternative text follows the selected version when both versions reuse an asset", async ({ page, request }) => {
  const { campaign, morning, evening } = await seedMap(request, "Shared image test campaign");
  await page.goto(`/table/map?campaign=${campaign.id}`);
  const version = (name: string) => page.getByRole("group", { name: "Image version" }).getByRole("button", { name, exact: true });
  const canvas = page.getByRole("region", { name: "Interactive campaign map" });
  const image = canvas.locator(".leaflet-image-layer");
  await expect(version(morning.name)).toHaveAttribute("aria-pressed", "true");
  await expect(image).toHaveAttribute("alt", "Morning");

  await version(evening.name).tap();
  await expect(canvas.getByLabel("Evening patrol", { exact: true })).toBeVisible();
  await expect(image).toHaveAttribute("alt", "Evening");
});

test("Table long press moves the party pin with undo", async ({ page, request }) => {
  const { campaign, mapId } = await seedMap(request, "Party move test campaign");
  const send = api(request);
  const path = `/campaigns/${campaign.id}/maps/${mapId}/markers`;
  const party = await send<{ x: number; y: number }>(path, "POST", {
    ...newSyncFields(), campaignId: campaign.id, mapId, kind: "party", label: "Party", icon: "",
    entityId: null, childMapId: null, hidden: false, mapVersionId: null, x: 0.2, y: 0.2,
  }, 201);
  await page.goto(`/table/map?campaign=${campaign.id}`);
  const canvas = page.getByRole("region", { name: "Interactive campaign map" });
  await expect(canvas.getByLabel("Party", { exact: true })).toBeVisible();
  const box = (await canvas.locator(".leaflet-image-layer").boundingBox())!;
  const point = { x: Math.round(box.x + box.width * 0.8), y: Math.round(box.y + box.height * 0.8) };
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(700);
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.getByRole("button", { name: "Move party here" }).tap();
  await expect(page.getByText("Party moved")).toBeVisible();
  const moved = (await send<{ items: Array<{ kind: string; x: number }> }>(path)).items.find(marker => marker.kind === "party")!;
  expect(moved.x).toBeCloseTo(0.8, 1);
  await page.getByRole("button", { name: "Undo" }).tap();
  await expect.poll(async () => (await send<{ items: Array<{ kind: string; x: number }> }>(path)).items
    .find(marker => marker.kind === "party")!.x).toBeCloseTo(party.x, 5);
});

test("World shares the directory and shop reader while PC requires explicit editing", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Reader test campaign" }, 201);
  const scope = `/campaigns/${campaign.id}`;
  const place = await send<Entity>(scope + "/entities", "POST", {
    name: "Ember Quarter", type: "location", data: { kind: "district", zone: { danger: "wild" } },
  }, 201);
  const owner = await send<Entity>(scope + "/entities", "POST", { name: "Ari Flint", type: "npc", data: {} }, 201);
  const upload = await request.post(API_BASE + scope + "/assets", {
    multipart: {
      id: randomUUID(),
      file: { name: "shop.png", buffer: mapImage(), mimeType: "image/png" },
    },
  });
  expect(upload.status()).toBe(201);
  const asset: MapAsset = await upload.json();
  const shop = await send<Entity>(scope + "/entities", "POST", {
    name: "Firefly Inn", type: "shop", parentId: place.id, imageAssetId: asset.id,
    body: `Ask @[the innkeeper](entity:${owner.id}).\n\n![Sign](${API_BASE}${scope}/assets/${asset.id})`,
    data: {
      businessType: "Inn", ownerId: owner.id,
      inventory: [{ name: "Lantern", ref: null, priceCp: 0, quantity: 0 }],
      menu: [{ name: "Stew", ref: null, priceCp: 5, quantity: null, notes: "Served hot" }],
    },
  }, 201);

  await page.goto(`/manage/world?campaign=${campaign.id}`);
  const directory = page.getByRole("region", { name: "World directory" });
  await directory.getByRole("button", { name: "Shops", exact: true }).click();
  await directory.getByRole("searchbox").fill("Firefly");
  await directory.getByRole("link", { name: /Firefly Inn/ }).click();
  const reader = page.getByRole("article");
  await expect(reader.getByRole("heading", { name: shop.name })).toBeVisible();
  await expect(reader.getByRole("img", { name: shop.name })).toBeVisible();
  await expect.poll(() => reader.getByRole("img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(400);
  // The notes do not repeat the entry's own photo; a tap opens it whole where it is.
  await reader.getByRole("button", { name: shop.name }).click();
  await expect.poll(() => reader.getByRole("img").evaluate(img => [img.clientWidth, img.clientHeight])).toEqual([400, 250]);
  await expect(reader.getByRole("link", { name: place.name })).toBeVisible();
  await expect(reader.getByRole("link", { name: owner.name })).toBeVisible();
  await expect(reader.getByRole("link", { name: "the innkeeper" })).toHaveAttribute("href", new RegExp(`/manage/world/${owner.id}`));
  await expect(reader.getByRole("table", { name: "Inventory" }).getByRole("cell", { name: "0 cp" })).toBeVisible();
  await expect(reader.getByRole("table", { name: "Menu" }).getByText("Served hot")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);

  await reader.getByRole("button", { name: "Edit entry" }).click();
  await reader.getByRole("textbox", { name: "Name", exact: true }).first().fill("Changed draft");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Discard" }).click();
  await expect(reader.getByRole("heading", { name: shop.name })).toBeVisible();
  await reader.getByRole("button", { name: "Edit entry" }).click();
  await reader.getByRole("textbox", { name: "Name", exact: true }).first().fill("Firefly Tavern");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(reader.getByRole("heading", { name: "Firefly Tavern" })).toBeVisible();
  await reader.getByRole("link", { name: place.name }).click();
  await expect(reader.getByRole("heading", { name: "Effective zone profile" })).toBeVisible();
  await expect(reader.getByText("Wild", { exact: true })).toBeVisible();
  await expect(reader.getByRole("link", { name: /Firefly Tavern/ })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(`**/assets/${asset.id}`, route => route.abort());
  await page.goto(`/table/world/${shop.id}?campaign=${campaign.id}`);
  await expect(reader.getByRole("heading", { name: "Firefly Tavern" })).toBeVisible();
  await expect(reader.locator(".world-cover > svg")).toBeVisible();
  await expect(reader.getByRole("img")).toHaveCount(0);
  await expect(reader.getByRole("button", { name: "Edit entry" })).toHaveCount(0);
  await reader.getByRole("link", { name: "the innkeeper" }).click();
  await expect(reader.getByRole("heading", { name: owner.name })).toBeVisible();
  // Once as what the owner has, once as the entry whose notes mention them.
  await expect(reader.getByRole("link", { name: /^Firefly Tavern Shop/ })).toHaveCount(2);

  await page.goto(`/manage/world/${shop.id}?campaign=${campaign.id}`);
  await reader.getByRole("button", { name: "Edit entry" }).click();
  await reader.getByLabel("Actions").click();
  const deleteEntry = reader.getByRole("button", { name: "Delete entry" });
  await deleteEntry.click();
  const confirm = page.getByRole("dialog");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  expect((await send<Entity>(scope + "/entities/" + shop.id)).name).toBe("Firefly Tavern");
  await reader.getByLabel("Actions").click();
  await deleteEntry.click();
  await confirm.getByRole("button", { name: "Delete entry" }).click();
  await expect(page.getByText("Firefly Tavern", { exact: true })).toHaveCount(0);
  await send(scope + "/entities/" + shop.id, "GET", undefined, 404);
});

test("Rows line up whether an entry has a photo, a broken one or none", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Portrait test campaign" }, 201);
  const scope = `/campaigns/${campaign.id}`;
  const upload = async (side: number) => {
    const response = await request.post(API_BASE + scope + "/assets", {
      multipart: { id: randomUUID(), file: { name: "portrait.png", buffer: mapImage(side, side), mimeType: "image/png" } },
    });
    expect(response.status()).toBe(201);
    return (await response.json() as MapAsset).id;
  };
  const photo = await upload(300);
  const broken = await upload(301);
  const place = await send<Entity>(scope + "/entities", "POST", { name: "Harbour", type: "location", data: { kind: "district" } }, 201);
  const add = (name: string, imageAssetId: string | null) => send<Entity>(scope + "/entities", "POST",
    { name, type: "npc", parentId: place.id, imageAssetId, data: {} }, 201);
  await add("Ana", photo);
  await add("Bruno", broken);
  await add("Clara", null);

  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/assets/${photo}`, async route => { await held; await route.continue(); });
  await page.route(`**/assets/${broken}`, async route => { await held; await route.abort(); });

  const rowsOf = (list: Locator) => list.getByRole("listitem").filter({ hasText: /Ana|Bruno|Clara/ }).evaluateAll(rows => rows.map(row => {
    const box = row.getBoundingClientRect();
    const mark = row.querySelector(".ui-mark")!.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents([...row.querySelectorAll("*")].find(node => /^(Ana|Bruno|Clara)$/.test(node.firstChild?.textContent ?? ""))!);
    return {
      marks: [...row.querySelectorAll("svg, img")].filter(visual => getComputedStyle(visual).visibility === "visible").length,
      mark: [mark.x - box.x, mark.width, mark.height].map(Math.round),
      text: Math.round(text.getBoundingClientRect().x - box.x), height: Math.round(box.height),
    };
  }));
  // Each list the same entries show up in: the directory, the entry's "Here" section and its Table version.
  const lists: Array<[string, Locator]> = [
    [`/manage/world?campaign=${campaign.id}`, page.getByRole("region", { name: "World directory" })],
    [`/manage/world/${place.id}?campaign=${campaign.id}`, page.getByRole("article")],
    [`/table/world/${place.id}?campaign=${campaign.id}`, page.getByRole("article")],
  ];
  for (const [index, [path, list]] of lists.entries()) {
    await page.goto(path);
    await expect(list.getByRole("link", { name: /Clara/ })).toBeVisible();
    const waiting = await rowsOf(list);
    expect(waiting).toHaveLength(3);
    // One leading visual per row, and every row the same: slot, start of the name and height.
    for (const row of waiting) expect(row).toEqual({ ...waiting[0], marks: 1 });
    if (index === 0) release();
    await expect.poll(() => list.locator(".ui-mark img").evaluateAll(images =>
      images.map(image => (image as HTMLImageElement).naturalWidth))).toEqual([300]);
    // The photo covers its icon; the one that failed leaves its icon in place. Nothing moved.
    for (const name of ["Ana", "Bruno", "Clara"])
      await expect(list.getByRole("listitem").filter({ hasText: name }).locator(".ui-mark > img")).toHaveCount(name === "Ana" ? 1 : 0);
    expect(await rowsOf(list)).toEqual(waiting);
  }
});

test("World directory keeps its search and type in the URL and reads light rows", async ({ page, request }) => {
  const send = api(request);
  const campaign = await send<Campaign>("/campaigns", "POST", { name: "Directory test campaign" }, 201);
  const scope = `/campaigns/${campaign.id}/entities`;
  const quay = await send<Entity>(scope, "POST", { name: "Quay", type: "location", data: { kind: "district" } }, 201);
  const keeper = await send<Entity>(scope, "POST", { name: "Quillwen", type: "npc", parentId: quay.id, data: {},
    body: `Sleeps at the @[old quay](entity:${quay.id}).` }, 201);
  await send(scope, "POST", { name: "Quill shop", type: "shop", data: { businessType: "Inks" } }, 201);
  const requests: string[] = [];
  page.on("request", sent => requests.push(sent.url()));

  await page.goto(`/manage/world?campaign=${campaign.id}`);
  const directory = page.getByRole("region", { name: "World directory" });
  const names = directory.locator(".world-directory-cards").getByRole("link");
  const search = directory.getByRole("searchbox");
  await expect(names).toHaveText(["Quay", "Quill shop", "Quillwen"]);
  await expect(directory.getByRole("listitem").filter({ hasText: "Quillwen" })).toContainText("Quay");
  expect(requests.filter(url => url.includes("MarkdownPreview"))).toEqual([]);
  expect(requests.filter(url => /\/entities\?(?!view=index)/.test(url))).toEqual([]);

  await search.pressSequentially("quil");
  await expect(page).toHaveURL(/[?&]q=quil(&|$)/);
  await expect(names).toHaveText(["Quill shop", "Quillwen"]);
  // Editing in the middle keeps the caret in place.
  await search.press("Home");
  await search.press("ArrowRight");
  await search.pressSequentially("uu");
  await expect(search).toHaveValue("quuuil");
  await expect(page).toHaveURL(/q=quuuil/);
  await search.fill("quil");
  await directory.getByRole("button", { name: "NPCs", exact: true }).click();
  await expect(page).toHaveURL(/types=npc/);
  await expect(names).toHaveText(["Quillwen"]);

  requests.length = 0;
  await names.click();
  const reader = page.getByRole("article");
  await expect(reader.getByText("Sleeps at the")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/world/${keeper.id}\\?.*q=quil&types=npc`));
  expect(requests.filter(url => url.endsWith("/entities/" + keeper.id))).toHaveLength(1);

  // A link inside the entry does not carry the filter; the directory keeps it.
  await reader.getByRole("link", { name: "old quay" }).click();
  await expect(reader.getByRole("heading", { name: "Quay", exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/world/${quay.id}\\?.*q=quil&types=npc`));
  await page.reload();
  await expect(names).toHaveText(["Quillwen"]);
  await expect(search).toHaveValue("quil");
  await page.goBack();
  await expect(reader.getByRole("heading", { name: "Quillwen" })).toBeVisible();

  await search.fill("");
  await expect(page).not.toHaveURL(/q=/);
  await directory.getByRole("button", { name: "All", exact: true }).click();
  await expect(page).not.toHaveURL(/types=/);
  await expect(names).toHaveCount(3);

  await page.goto(`/table/world?campaign=${campaign.id}&types=npc,shop`);
  await expect(names).toHaveText(["Quill shop", "Quillwen"]);
});

test("Table toolbar creates, moves, splits and reunites party groups", async ({ page, request, context }) => {
  const { campaign, mapId } = await seedMap(request, "Split party test");
  const path = `/campaigns/${campaign.id}/maps/${mapId}/markers`;
  const send = api(request);
  const markerRows = async () => (await send<{ items: Array<{ kind: string; label: string; x: number }> }>(path))
    .items.filter(marker => marker.kind === "party");
  const throttle = await context.newCDPSession(page);
  await throttle.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`/table/map?campaign=${campaign.id}`);
  await page.getByRole("combobox", { name: "Language" }).selectOption("es");
  const image = page.locator(".leaflet-image-layer");
  await expect(image).toBeVisible();
  async function tapMap(x: number, y: number) {
    const box = (await image.boundingBox())!;
    await page.touchscreen.tap(box.x + x * box.width, box.y + y * box.height);
  }

  await page.getByRole("button", { name: "Mover grupo", exact: true }).tap();
  await tapMap(0.25, 0.3);
  await expect.poll(markerRows).toMatchObject([{ label: "Grupo" }]);
  await page.getByRole("button", { name: "Mover grupo", exact: true }).tap();
  await tapMap(0.75, 0.3);
  await expect.poll(async () => (await markerRows())[0]?.x).toBeCloseTo(0.75, 1);

  await page.getByRole("button", { name: "Dividir grupo" }).tap();
  await page.getByLabel("Nombre del grupo (opcional)").fill("Exploradores");
  await tapMap(0.3, 0.75);
  await expect.poll(async () => (await markerRows()).map(row => row.label).sort()).toEqual(["Exploradores", "Grupo"]);
  const groups = page.getByRole("combobox", { name: "Grupo", exact: true });
  await expect(groups.locator("option:checked")).toHaveText("Exploradores");

  await page.getByRole("button", { name: "Reunir" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Reunir" }).tap();
  await expect.poll(markerRows).toMatchObject([{ label: "Exploradores" }]);
  await page.reload();
  await expect(page.getByLabel("Exploradores", { exact: true })).toBeVisible();
  expect((await markerRows())[0]?.x).toBeCloseTo(0.3, 1);
});
