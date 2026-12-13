import { randomUUID } from "node:crypto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../../server/src/core/app";
import { openDb } from "../../server/src/db/db";
import { api } from "../src/core/api";
import { newSessionId, openCampaignSync, type SessionData } from "../src/sync";
import type { SyncPage } from "../src/sync/types";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => { headers[key] = value; });
    const reply = await app.inject({
      method: (init?.method ?? "GET") as "GET" | "POST" | "PUT" | "DELETE",
      url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      headers,
      ...(typeof init?.body === "string" && { payload: init.body }),
    });
    return new Response(reply.body, {
      status: reply.statusCode,
      statusText: reply.statusMessage,
      headers: reply.headers as Record<string, string>,
    });
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await app.close();
  db.close();
});

const session: SessionData = {
  name: "Test session",
  status: "draft",
  prep: { characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "" },
};

function request<T>(path: string, init?: RequestInit): Promise<T> {
  return api<T>(path, init);
}

async function makeCampaign() {
  const { id } = await request<{ id: string }>("/campaigns", { method: "POST", body: '{"name":"Test campaign"}' });
  return { id, changes: "/sync/changes?campaignId=" + id, sessions: "/campaigns/" + id + "/sessions" };
}

function postSession(path: string, id: string) {
  return request(path, { method: "POST", body: JSON.stringify({ ...session, id }) });
}

it("snapshots and pages across foreign changes, coalesces updates, and replicates tombstones", async () => {
  const first = await makeCampaign();
  const second = await makeCampaign();
  const id = randomUUID();
  await postSession(first.sessions, id);
  const snapshot = await request<SyncPage>(first.changes);
  expect(snapshot.items).toMatchObject([
    { table: "campaigns", record: { id: first.id } },
    { table: "sessions", record: { id, version: 0, ...session } },
  ]);

  await postSession(second.sessions, randomUUID());
  await request(first.sessions + "/" + id, { method: "PUT", body: JSON.stringify({ ...session, version: 0 }) });
  await request(first.sessions + "/" + id + "?version=1", { method: "DELETE" });
  let checkpoint = snapshot.cursor;
  const foreign = await request<SyncPage>(first.changes + "&limit=1&since=" + checkpoint);
  expect(foreign).toMatchObject({ hasMore: true, items: [] });
  expect(foreign.cursor).not.toBe(checkpoint);
  const update = await request<SyncPage>(first.changes + "&limit=1&since=" + foreign.cursor);
  expect(update).toMatchObject({ hasMore: true, items: [{ table: "sessions", record: { id, version: 2 } }] });
  checkpoint = update.cursor;
  const last = await request<SyncPage>(first.changes + "&limit=1&since=" + checkpoint);
  expect(last).toMatchObject({ hasMore: false, items: [{ table: "sessions", record: {
    id, version: 2, deletedAt: expect.any(String),
  } }] });
  await expect(request(second.changes + "&since=" + last.cursor)).rejects.toMatchObject({ code: "sync_cursor_invalid" });
  db.prepare("DELETE FROM change_log WHERE record_id = ? AND version = 2").run(id);
  await expect(request(first.changes + "&since=" + checkpoint)).rejects.toMatchObject({ code: "sync_cursor_invalid" });
});

it("persists offline session writes through reopening and resolves a PC edit without losing the tablet draft", async () => {
  const campaign = await makeCampaign();
  const other = await makeCampaign();
  const indexedDB = new IDBFactory();
  let online = true;
  const options = { indexedDB, request: <T>(path: string, init?: RequestInit) =>
    online ? request<T>(path, init) : Promise.reject(new TypeError("offline")) };
  let tablet = await openCampaignSync(campaign.id, options);
  await tablet.sync();
  const id = newSessionId();
  online = false;
  await tablet.enqueue({ kind: "create", id, data: session });
  await expect(tablet.sync()).rejects.toThrow("offline");
  tablet.close();

  tablet = await openCampaignSync(campaign.id, options);
  const otherTablet = await openCampaignSync(other.id, options);
  expect((await otherTablet.read()).pending).toEqual([]);
  expect((await tablet.read()).pending).toHaveLength(1);
  online = true;
  expect((await tablet.sync()).records["sessions/" + id]?.record).toMatchObject({ ...session, version: 0 });
  const local = { ...session, prep: { ...session.prep, opening: "Tablet notes" } };
  const draft = await tablet.enqueue({ kind: "update", id, version: 0, data: local });
  await request(campaign.sessions + "/" + id, { method: "PUT", body: JSON.stringify({ ...session, name: "PC edit", version: 0 }) });
  const conflict = await tablet.sync();
  expect(conflict.pending).toMatchObject([{ operationId: draft, mutation: { data: local }, issue: { kind: "conflict" } }]);
  expect(conflict.records["sessions/" + id]?.record).toMatchObject({ name: "PC edit", version: 1 });
  await expect(tablet.resolve(draft, { kind: "update", id, version: 0, data: local })).rejects.toThrow("cached session");
  expect((await tablet.read()).pending).toHaveLength(1);
  await tablet.resolve(draft, { kind: "update", id, version: 1, data: { ...local, name: "PC edit" } });
  expect((await tablet.sync()).pending).toEqual([]);
  expect(await request(campaign.sessions + "/" + id)).toMatchObject({ name: "PC edit", prep: local.prep, version: 2 });
  await tablet.enqueue({ kind: "delete", id, version: 2 });
  expect((await tablet.sync()).records["sessions/" + id]?.record.deletedAt).toEqual(expect.any(String));
  expect((await otherTablet.sync()).records["sessions/" + id]).toBeUndefined();
  otherTablet.close();
  tablet.close();
});

it("keeps a draft when a committed response is lost and prevents duplicate creates on retry", async () => {
  const campaign = await makeCampaign();
  let loseResponse = true;
  const tablet = await openCampaignSync(campaign.id, { indexedDB: new IDBFactory(), async request<T>(path: string, init?: RequestInit) {
    const response = await request<T>(path, init);
    if (init?.method === "POST" && loseResponse) {
      loseResponse = false;
      throw new TypeError("Connection lost after commit");
    }
    return response;
  } });
  await tablet.sync();
  const id = randomUUID();
  const draft = await tablet.enqueue({ kind: "create", id, data: session });
  expect((await tablet.sync()).pending).toMatchObject([{ issue: { kind: "unconfirmed" } }]);
  await tablet.resolve(draft, "retry");
  const conflict = await tablet.sync();
  expect(conflict.pending).toMatchObject([{ issue: { kind: "conflict" } }]);
  expect(conflict.records["sessions/" + id]?.record).toMatchObject({ version: 0 });
  expect(db.prepare("SELECT count(*) AS count FROM change_log WHERE record_id = ?").get(id)).toEqual({ count: 1 });
  tablet.close();
});

it("replaces an invalid checkpoint and blocks queued writes until review", async () => {
  const campaign = await makeCampaign();
  const id = randomUUID();
  await postSession(campaign.sessions, id);
  const tablet = await openCampaignSync(campaign.id, { indexedDB: new IDBFactory(), request });
  const before = await tablet.sync();
  const draft = await tablet.enqueue({ kind: "update", id, version: 0, data: session });
  db.transaction(() => {
    db.prepare("DELETE FROM change_log WHERE record_id = ?").run(id);
    db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  })();
  const after = await tablet.sync();
  expect(after.cursor).not.toBe(before.cursor);
  expect(after.records["sessions/" + id]).toBeUndefined();
  expect(after.pending).toMatchObject([{ operationId: draft, issue: { kind: "checkpoint" } }]);
  tablet.close();
});

it("only sets content-type application/json when a non-FormData body is sent, so empty-body DELETE works with Fastify 5", async () => {
  const seenHeaders: Array<{ method: string; contentType: string | null }> = [];
  const baseFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const contentType = new Headers(init?.headers).get("content-type");
    seenHeaders.push({ method, contentType });
    if (init?.body instanceof FormData) {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return baseFetch(input, init);
  });

  const campaign = await makeCampaign();
  const id = newSessionId();
  await postSession(campaign.sessions, id);

  const tablet = await openCampaignSync(campaign.id, { indexedDB: new IDBFactory() });
  await tablet.sync();
  await tablet.enqueue({ kind: "delete", id, version: 0 });
  const afterDelete = await tablet.sync();
  expect(afterDelete.pending).toEqual([]);
  expect(afterDelete.records["sessions/" + id]?.record.deletedAt).toEqual(expect.any(String));
  tablet.close();

  const deleteCall = seenHeaders.find(call => call.method === "DELETE");
  expect(deleteCall).toEqual({ method: "DELETE", contentType: null });
  const postCall = seenHeaders.find(call => call.method === "POST");
  expect(postCall).toEqual({ method: "POST", contentType: "application/json" });
  const getCall = seenHeaders.find(call => call.method === "GET");
  expect(getCall).toEqual({ method: "GET", contentType: null });

  const form = new FormData();
  form.append("name", "test");
  await api("/upload-check", { method: "POST", body: form });
  expect(seenHeaders.at(-1)).toEqual({ method: "POST", contentType: null });
});
