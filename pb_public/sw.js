/* Keeps the app shell available with no signal so Quick note can open and save offline.
   Network first, so updates always win when you're online; the cache is only the fallback. */
const CACHE = "corkboard-shell-v1";
const SHELL = ["index.html", "adapter.js", "vendor/pocketbase.umd.js", "manifest.webmanifest", "favicon.png", "icon-192.png", "icon-512.png", "apple-touch-icon.png"];
const PATHS = new Set(SHELL.map(p => "/" + p));
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  if (u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/_/")) return;
  const nav = r.mode === "navigate";
  if (!nav && !PATHS.has(u.pathname)) return;
  const key = nav ? "/index.html" : u.pathname;
  e.respondWith((async () => {
    try {
      const res = await fetch(r);
      if (res.ok) { const c = await caches.open(CACHE); c.put(key, res.clone()); }
      return res;
    } catch (err) {
      const hit = await (await caches.open(CACHE)).match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});
