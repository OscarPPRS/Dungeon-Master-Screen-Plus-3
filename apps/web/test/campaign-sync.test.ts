import { randomUUID } from "node:crypto";
import { API_BASE } from "@dmsp/shared";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it } from "vitest";
import { buildApp } from "../../server/src/core/app";
import { openDb } from "../../server/src/db/db";
import { ApiRequestError } from "../src/core/api";
import { newSessionId, openCampaignSync, type SessionData } from "../src/sync";
import type { SyncPage } from "../src/sync/types";

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;

beforeEach(() => {
  db = openDb(":memory:");
  app = buildApp({ db, config: { port: 0, host: "localhost", appDataDir: ".", fivetoolsDataDir: null } });
});

afterEach(async () => {
  await app.close();
  db.close();
});

const session: SessionData = {
  name: "Test session",
  status: "draft",
  prep: { characters: "", opening: "", scenes: "", discoveries: "", locations: "", npcs: "", opposition: "", rewards: "" },
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const reply = await app.inject({
    method: (init?.method ?? "GET") as "GET" | "POST" | "PUT" | "DELETE",
    url: API_BASE + path,
    ...(typeof init?.body === "string" && { headers: { "content-type": "application/json" }, payload: init.body }),
  });
  const result = reply.json();
  if (reply.statusCode >= 400) throw new ApiRequestError(reply.statusCode, result.error.code, result.error.message);
  return result as T;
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
