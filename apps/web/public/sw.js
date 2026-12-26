const shell = "krikbuzz-offline-v2";
const cards = "krikbuzz-scorecards-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(shell).then((cache) => cache.addAll(["/offline-scorecard.html", "/offline-scorecard.js"])));
  void self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.delete("krikbuzz-offline-v1").then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate" && /^\/matches\/[\w-]+\/?$/.test(url.pathname)) {
    event.respondWith(fetch(request).catch(async () => (await caches.open(shell)).match("/offline-scorecard.html")));
  } else if (url.pathname === "/offline-scorecard.js") {
    event.respondWith(caches.open(shell).then(async (cache) => await cache.match(request) ?? fetch(request)));
  } else if (/^\/api\/matches\/[\w-]+\/scorecard$/.test(url.pathname) && !url.search) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const body = await response.clone().json();
          const cache = await caches.open(cards);
          await cache.put(request, new Response(JSON.stringify({ ...body, cachedAt: new Date().toISOString() }), {
            headers: { "content-type": "application/json" }
          }));
        }
        return response;
      } catch {
        return (await caches.open(cards)).match(request).then((response) => response ?? Response.error());
      }
    })());
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  try {
    const { matchId, seq, body } = event.data.json();
    if (typeof matchId !== "string" || !/^[\w-]{1,80}$/.test(matchId) || !Number.isSafeInteger(seq) || typeof body !== "string") return;
    event.waitUntil((async () => {
      const muted = await caches.open("krikbuzz-muted-matches")
        .then((cache) => cache.match("/matches/" + matchId)).catch(() => null);
      if (muted) return;
      await self.registration.showNotification("Wicket · Krikbuzz Live", {
        body, tag: `${matchId}:${seq}`, icon: "/krikbuzz-192.png", data: { matchId }
      });
    })());
  } catch { return; }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const id = event.notification.data?.matchId;
  if (typeof id === "string" && /^[\w-]{1,80}$/.test(id)) event.waitUntil(self.clients.openWindow(`/matches/${id}`));
});
