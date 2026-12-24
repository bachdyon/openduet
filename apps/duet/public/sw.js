// openduet service worker: makes the app installable and shows Web Push notifications.
// Payload: { title, body, tag?, url? } (see apps/server/src/duet/Push.ts).

// Keeps the app's files: hashed build files never change; the page is asked for first, and the
// kept copy is used only when the network is slow or gone.
const FILES = "openduet-files-v1";
const PAGE_WAIT_MS = 2500;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== FILES) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);

const keep = async (request, response) => {
  if (response.ok && response.type === "basic") {
    const cache = await caches.open(FILES);
    await cache.put(request, response.clone());
  }
  return response;
};

// Each build names new files; the ones the current page no longer loads go.
const prune = async (page) => {
  const names = new Set(page.match(/assets\/[^"' )]+/g) ?? []);
  if (names.size === 0) return;
  const cache = await caches.open(FILES);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/duet/assets/") && !names.has(path.slice("/duet/".length)))
      await cache.delete(request);
  }
};

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/duet/assets/")) {
    event.respondWith(
      (async () => (await caches.match(request)) ?? keep(request, await fetch(request)))(),
    );
    return;
  }
  if (request.mode !== "navigate" || !url.pathname.startsWith("/duet")) return;
  event.respondWith(
    (async () => {
      const network = fetch(request).then(async (response) => {
        await keep("/duet/", response);
        if (response.ok) await prune(await response.clone().text());
        return response;
      });
      const kept = await caches.match("/duet/");
      if (kept === undefined) return network;
      // A page from a server that answers in time is always newer; the kept one covers the rest.
      const late = new Promise((resolve) => setTimeout(() => resolve(kept), PAGE_WAIT_MS));
      return Promise.race([network.catch(() => kept), late]);
    })(),
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    (async () => {
      // Skip the notification when the app is already on screen: the chat shows it.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.some((client) => client.visibilityState === "visible")) return;
      await self.registration.showNotification(data.title || "openduet", {
        body: data.body || "",
        tag: data.tag || "openduet",
        renotify: true,
        icon: "/duet/icon.svg",
        badge: "/duet/icon.svg",
        data: { url: data.url || "/duet/" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/duet/";
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).pathname.startsWith("/duet"));
      if (open) {
        await open.focus();
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
