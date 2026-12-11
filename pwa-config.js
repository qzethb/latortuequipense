// Réglages partagés par les pages (pwa.js) et par le service worker (sw.js).
// La clé VAPID publique est faite pour être publique : seule la clé privée est secrète
// (elle reste dans les secrets GitHub, jamais dans ce dépôt).
(function (portee) {
  "use strict";

  portee.TORTUE_PWA = Object.freeze({
    // Chemin du Worker Cloudflare qui garde la liste des abonnés (même domaine, pas de CORS).
    api: "/api/push",
    cleVapid: "BB0VuBf0SNND2iwiOoSjgWTtqn5FYqLfQHjJGC_xnP-bmEx92rS038nG0Zw8VujGgsjpKI1gRT6JgHQFhK8qBw4",

    // La clé VAPID s'écrit en base64 « URL-safe » ; le navigateur la veut en octets.
    cleVersOctets(cle) {
      const rembourrage = "=".repeat((4 - (cle.length % 4)) % 4);
      const base64 = (cle + rembourrage).replace(/-/g, "+").replace(/_/g, "/");
      const binaire = atob(base64);
      return Uint8Array.from(binaire, (caractere) => caractere.charCodeAt(0));
    },
  });
})(self);
