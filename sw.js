/* Service worker: only shows "new critique" notifications and opens the
   critique when one is tapped. It caches nothing. */

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) {}
  event.waitUntil(self.registration.showNotification(data.title || "my-cinematek", {
    body: data.body || "Une nouvelle critique est en ligne.",
    icon: "/icons/icon-192.png",
    tag: data.tag,
    data: { url: data.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    return open ? open.navigate(url).then((client) => client?.focus()) : self.clients.openWindow(url);
  }));
});
