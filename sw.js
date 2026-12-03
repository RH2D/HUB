/*
 * RH3D Hub service worker: makes the hub installable and opens its pages when you're offline.
 * Strategy: always try the network first (so an update to any tool shows up right away),
 * and fall back to the last copy only when offline. It only touches this site's own files:
 * calls to Google (sign-in, Apps Script) pass straight through and are never stored.
 */
const CACHE = "rh3d-hub-v1";
const SHELL = ["./", "index.html", "config.js", "shared/hub.js", "shared/hub.css", "hub-page.js", "hub-page.css", "manifest.webmanifest", "icons/icon.svg"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("rh3d-hub-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;   // Google traffic: not ours
  if (!url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(req, { cache: "no-cache" });                     // revalidate with GitHub Pages
      if (res.ok && res.type === "basic") {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === "navigate") return (await caches.match("index.html")) || Response.error();
      return Response.error();
    }
  })());
});
