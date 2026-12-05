// Wird vom Service Worker geladen (vite.config.ts → workbox.importScripts).
// Zeigt Erinnerungen an und öffnet beim Antippen den Tagesablauf.
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || "Budgetwerk";
  const tasks = [
    self.registration.showNotification(title, {
      body: data.body || "Du hast heute offene Aufgaben.",
      icon: "icon-192.png",
      badge: "icon-192.png",
      tag: "budgetwerk-aufgaben",
      renotify: true,
      data: { url: data.url || "./#/aufgaben" },
    }),
  ];
  if (typeof data.count === "number" && self.navigator && self.navigator.setAppBadge) tasks.push(self.navigator.setAppBadge(data.count).catch(() => {}));
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "./#/aufgaben", self.registration.scope).href;
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (c.url.startsWith(self.registration.scope) && !c.url.includes("/teilewerk/")) {
        await c.focus();
        if ("navigate" in c) { try { await c.navigate(url); } catch { /* egal */ } }
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
