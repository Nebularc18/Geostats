const CACHE_NAME = "geostats-mysteries-v3";
const OFFLINE_FILES = ["/offline.html","/mysteries", "/geostats-icon.svg", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(OFFLINE_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("geostats-mysteries-") && name !== CACHE_NAME).map((name) => caches.delete(name))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const cacheable = url.pathname === "/mysteries" || url.pathname.startsWith("/_next/static/") || OFFLINE_FILES.includes(url.pathname);
  if (!cacheable) {
    if (event.request.mode === "navigate") event.respondWith(fetch(event.request).catch(async()=>await caches.match("/offline.html")||Response.error()));
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(async () => (await caches.match(event.request)) || (event.request.mode === "navigate" ? await caches.match("/mysteries") : undefined) || Response.error())
  );
});
