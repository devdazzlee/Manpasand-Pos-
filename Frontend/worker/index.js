/* Custom next-pwa worker — Web Push for inventory alerts */
self.addEventListener("push", (event) => {
  let data = {
    title: "MANPASAND POS",
    body: "Stock transfer update",
    url: "/?tab=transfers",
    tag: "manpasand-transfer",
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    }
  } catch {
    try {
      data.body = event.data ? event.data.text() : data.body;
    } catch {
      /* ignore */
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title || "MANPASAND POS", {
      body: data.body || "",
      icon: "/icons/icon-192x192.png",
      badge: "/icons/icon-96x96.png",
      tag: data.tag || "manpasand-transfer",
      data: { url: data.url || "/?tab=transfers" },
      renotify: true,
      requireInteraction: true,
      vibrate: [180, 80, 180],
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/?tab=transfers";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          if ("navigate" in client) {
            try {
              client.navigate(target);
            } catch {
              /* ignore */
            }
          }
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(target);
    }),
  );
});
