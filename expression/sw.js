// Service worker d'Expression : indépendant de celui de La Tortue (sw.js à la racine).
// Il ne gère que /expression/, avec ses propres caches, et garde le dernier numéro
// pour qu'on puisse le lire sans connexion.
//
// Pour repartir d'un cache neuf chez tous les lecteurs, changer VERSION.

const VERSION = "v2";
const CACHE = `expression-${VERSION}`;
const SORTIE_LIBRE = 3000; // ms d'attente du réseau avant de se rabattre sur la copie

const url = (chemin) => new URL(chemin, self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Le strict nécessaire, puis toutes les pages du dernier numéro.
    await Promise.allSettled(["./", "index.html", "logo.png", "icone.png", "numeros.json"]
      .map((chemin) => cache.add(new Request(url(chemin), { cache: "reload" }))));
    try {
      const reponse = await fetch(url("numeros.json"), { cache: "reload" });
      const numeros = await reponse.json();
      const dernier = numeros[0];
      const pages = Array.from({ length: dernier.pages }, (_, i) => url(`numeros/${dernier.id}/page-${String(i + 1).padStart(2, "0")}.webp`));
      await Promise.allSettled(pages.map((adresse) => cache.add(adresse)));
    } catch (erreur) {
      // Hors connexion à l'installation : les pages seront gardées au fil de la lecture.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const nom of await caches.keys()) {
      if (nom.startsWith("expression-") && nom !== CACHE) await caches.delete(nom);
    }
    await self.clients.claim();
  })());
});

const attendre = (ms) => new Promise((resolu) => setTimeout(resolu, ms));

async function garder(requete, reponse) {
  if (reponse.ok || reponse.type === "opaque") {
    try { await (await caches.open(CACHE)).put(requete, reponse.clone()); } catch (erreur) { /* quota */ }
  }
  return reponse;
}

// Page d'accueil et liste des numéros : le réseau d'abord (un nouveau numéro doit apparaître).
async function reseauDAbord(event, requete) {
  const reseau = fetch(requete, { cache: "no-cache" }).then((reponse) => garder(requete, reponse));
  event.waitUntil(reseau.catch(() => {}));
  const copie = await caches.match(requete, { ignoreSearch: true });
  try {
    if (!copie) return await reseau;
    return await Promise.race([reseau, attendre(SORTIE_LIBRE).then(() => copie)]);
  } catch (erreur) {
    return copie || Response.error();
  }
}

// Le reste (pages du journal, scripts, sons, polices) : la copie tout de suite, mise à jour derrière.
async function copieDAbord(event, requete) {
  const copie = await caches.match(requete);
  const reseau = fetch(requete).then((reponse) => garder(requete, reponse));
  event.waitUntil(reseau.catch(() => {}));
  return copie || reseau;
}

self.addEventListener("fetch", (event) => {
  const requete = event.request;
  if (requete.method !== "GET" || requete.headers.has("range")) return;
  const adresse = new URL(requete.url);

  if (adresse.hostname === "fonts.googleapis.com" || adresse.hostname === "fonts.gstatic.com") {
    event.respondWith(copieDAbord(event, requete));
    return;
  }
  if (adresse.origin !== self.location.origin || !adresse.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  if (/\.pdf$/i.test(adresse.pathname)) return; // le PDF se télécharge, il ne se garde pas

  if (requete.mode === "navigate" || adresse.pathname.endsWith("/numeros.json")) {
    event.respondWith(reseauDAbord(event, requete));
  } else {
    event.respondWith(copieDAbord(event, requete));
  }
});
