// CACHE and DIGESTS are generated from the Vite production output.
const FILES = Object.keys(DIGESTS);
const allowed = new Set(FILES);

function valid(path, response) {
  if (!response?.ok || response.redirected) return false;
  const type = response.headers.get("content-type") ?? "";
  if (path === "/index.html") return type.includes("text/html");
  if (path.endsWith(".js")) return type.includes("javascript");
  if (path.endsWith(".css")) return type.includes("text/css");
  return !type.includes("text/html");
}

async function inspect() {
  const cache = await caches.open(CACHE);
  const present = await Promise.all(FILES.map(async path => valid(path, await cache.match(path))));
  return { available: present.filter(Boolean).length, total: FILES.length };
}

async function populate() {
  const cache = await caches.open(CACHE);
  const results = await Promise.allSettled(FILES.map(async path => {
    if (valid(path, await cache.match(path))) return;
    const response = await fetch(path, { cache: "reload", credentials: "omit", redirect: "error" });
    if (!valid(path, response)) throw new Error("Missing shell asset: " + path);
    const bytes = await response.clone().arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
    if (digest !== DIGESTS[path]) throw new Error("Shell asset belongs to another build: " + path);
    await cache.put(path, response);
  }));
  const failed = results.find(result => result.status === "rejected");
  if (failed) throw failed.reason;
}

let preparation;
function prepare() {
  preparation ??= populate().finally(() => { preparation = undefined; });
  return preparation;
}

self.addEventListener("install", event => event.waitUntil(prepare()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith("dmsp-table-shell-") && key !== CACHE) await caches.delete(key);
  }
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const tableNavigation = event.request.mode === "navigate" &&
    (url.pathname === "/table" || url.pathname.startsWith("/table/"));
  const asset = allowed.has(url.pathname) && !url.search && event.request.mode !== "navigate";
  if (!tableNavigation && !asset) return;
  event.respondWith((async () => {
    const path = tableNavigation ? "/index.html" : url.pathname;
    const cache = await caches.open(CACHE);
    const cached = await cache.match(path);
    if (valid(path, cached)) return cached;
    return fetch(event.request);
  })());
});

self.addEventListener("message", event => {
  const port = event.ports[0];
  if (!port || !["inspect-shell", "prepare-shell"].includes(event.data)) return;
  event.waitUntil((async () => {
    try {
      if (event.data === "prepare-shell") await prepare();
      port.postMessage(await inspect());
    } catch {
      port.postMessage(null);
    }
  })());
});
