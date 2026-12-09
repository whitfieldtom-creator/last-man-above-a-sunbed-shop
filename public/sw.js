// Service worker for Friday reminder notifications. It does nothing else: no
// caching, no offline mode, so it can never serve a stale copy of the game.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// A push message arrived from the server. Browsers (iPhone especially)
// require every push to show a notification, so this always shows one.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Last Man Above A Sunbed Shop", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      tag: data.tag || "lmas",
      data: { url: data.url || "/menu" },
    })
  );
});

// Tapping it opens the game: reuse an open window if there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/menu", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      for (const client of windows) {
        try {
          await client.navigate(target);
          return client.focus();
        } catch (e) {
          // fall through to opening a new window
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
