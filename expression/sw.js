// Ce journal n'est plus hébergé ici. Ce service worker efface les copies gardées sur les
// appareils des lecteurs, puis se désinscrit. À conserver quelques mois.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const nom of await caches.keys()) {
      if (nom.startsWith("expression-")) await caches.delete(nom);
    }
    await self.registration.unregister();
  })());
});
