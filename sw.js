// Service worker de La Tortue : lecture hors ligne et notifications push.
//
// Pour forcer tous les lecteurs à repartir d'un cache neuf, changer VERSION.
// Les pages sont toujours demandées au réseau d'abord : un lecteur en ligne voit
// donc le dernier état du site ; le cache ne sert qu'en secours (hors connexion
// ou réseau trop lent).
importScripts("/pwa-config.js");

const VERSION = "v2";
const CACHE_BASE = `tortue-base-${VERSION}`;
const CACHE_PAGES = `tortue-pages-${VERSION}`;
const CACHE_RESSOURCES = `tortue-ressources-${VERSION}`;
const CACHES_ACTUELS = [CACHE_BASE, CACHE_PAGES, CACHE_RESSOURCES];

const PAGE_HORS_LIGNE = "/hors-ligne.html";
const MAX_PAGES = 60;
const MAX_RESSOURCES = 150;
const DELAI_RESEAU_MS = 5000;

// Le strict nécessaire pour afficher la page « hors connexion » avec la charte du site.
const PRECACHE = [
  PAGE_HORS_LIGNE,
  "/charte.css",
  "/menu.js",
  "/pwa.js",
  "/pwa-config.js",
  "/logo.svg",
  "/favicon/favicon.svg",
  "/favicon/web-app-manifest-192x192.png",
];

// Jamais mis en cache : l'administration (toujours à jour), l'API des notifications
// et les fichiers lourds (PDF, sons, vidéos).
const EXCLUS = /^\/(admin\.html|admin-app\/|moderation\.(html|js|css)|api\/)|^\/expression\/(numeros|sons)\/|\.(pdf|mp3|m4a|ogg|wav|mp4|webm|zip)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_BASE);
    // « allSettled » : un fichier absent ne doit pas empêcher l'installation.
    await Promise.allSettled(PRECACHE.map((url) => cache.add(new Request(url, { cache: "reload" }))));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const noms = await caches.keys();
    await Promise.all(
      noms
        .filter((nom) => nom.startsWith("tortue-") && !CACHES_ACTUELS.includes(nom))
        .map((nom) => caches.delete(nom)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const requete = event.request;
  // Les envois de formulaire, les requêtes partielles (PDF, sons) : le réseau, sans détour.
  if (requete.method !== "GET" || requete.headers.has("range")) return;

  const url = new URL(requete.url);

  if (url.origin === self.location.origin) {
    if (EXCLUS.test(url.pathname)) return;
    if (requete.mode === "navigate") {
      event.respondWith(repondrePage(event, requete));
    } else {
      event.respondWith(repondreRessource(event, requete));
    }
    return;
  }

  // Polices Google : gardées pour que le texte garde sa typographie hors connexion.
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(repondreRessource(event, requete));
  }
  // Tout le reste (statistiques GoatCounter, API GitHub...) passe directement par le réseau.
});

const attendre = (ms) => new Promise((resolu) => setTimeout(resolu, ms));

// Pages : réseau d'abord, copie en cache si le réseau échoue ou tarde trop.
async function repondrePage(event, requete) {
  const cache = await caches.open(CACHE_PAGES);

  const reseau = fetch(requete, { cache: "no-cache" }).then((reponse) => {
    if (reponse.ok && reponse.type === "basic") {
      cache.put(requete, reponse.clone())
        .then(() => limiter(CACHE_PAGES, MAX_PAGES))
        .catch(() => {});
    }
    return reponse;
  });
  // Même si on a répondu avec la copie, le téléchargement continue et met le cache à jour.
  event.waitUntil(reseau.catch(() => {}));

  const copie = await cache.match(requete, { ignoreSearch: true });
  try {
    if (!copie) return await reseau;
    return await Promise.race([reseau, attendre(DELAI_RESEAU_MS).then(() => copie)]);
  } catch (erreur) {
    return copie || (await caches.match(PAGE_HORS_LIGNE)) || Response.error();
  }
}

// Feuilles de style, scripts, images, polices : la copie tout de suite, mise à jour en arrière-plan.
async function repondreRessource(event, requete) {
  const cache = await caches.open(CACHE_RESSOURCES);
  const copie = await caches.match(requete);

  const reseau = fetch(requete).then((reponse) => {
    // « opaque » : feuille de style Google Fonts, qu'on ne peut pas inspecter mais qui se met en cache.
    if (reponse.ok || reponse.type === "opaque") {
      cache.put(requete, reponse.clone())
        .then(() => limiter(CACHE_RESSOURCES, MAX_RESSOURCES))
        .catch(() => {});
    }
    return reponse;
  });
  event.waitUntil(reseau.catch(() => {}));

  if (copie) return copie;
  return reseau;
}

// Garde les entrées les plus récentes : les plus anciennes sont supprimées en premier.
async function limiter(nomCache, maximum) {
  const cache = await caches.open(nomCache);
  const cles = await cache.keys();
  const surplus = cles.length - maximum;
  for (let i = 0; i < surplus; i += 1) await cache.delete(cles[i]);
}

/* ---------------------------------------------------------------------------
   Notifications push
   ------------------------------------------------------------------------ */

// Une notification ne doit pouvoir ouvrir qu'une page de ce site.
function adresseSure(valeur) {
  try {
    const url = new URL(valeur || "/", self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL("/", self.location.origin).href;
  } catch (erreur) {
    return new URL("/", self.location.origin).href;
  }
}

self.addEventListener("push", (event) => {
  let donnees = {};
  try {
    donnees = event.data ? event.data.json() : {};
  } catch (erreur) {
    donnees = { body: event.data ? event.data.text() : "" };
  }

  // Sur iPhone et sur Chrome, chaque push doit afficher une notification : on n'a pas le choix.
  event.waitUntil(self.registration.showNotification(donnees.title || "La Tortue", {
    body: donnees.body || "Une nouvelle publication est en ligne.",
    icon: "/favicon/web-app-manifest-192x192.png",
    badge: "/favicon/badge-96x96.png",
    tag: donnees.tag || undefined,
    lang: "fr",
    data: { url: adresseSure(donnees.url) },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const cible = adresseSure(event.notification.data && event.notification.data.url);

  event.waitUntil((async () => {
    const fenetres = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const dejaOuverte = fenetres.find((fenetre) => fenetre.url === cible);
    if (dejaOuverte) return dejaOuverte.focus();
    return self.clients.openWindow(cible);
  })());
});

// Le navigateur peut renouveler l'abonnement (clé expirée, données effacées) : on prévient le serveur.
self.addEventListener("pushsubscriptionchange", (event) => {
  const { api, cleVapid, cleVersOctets } = self.TORTUE_PWA;

  event.waitUntil((async () => {
    try {
      const nouvel = event.newSubscription || await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: cleVersOctets(cleVapid),
      });
      await fetch(`${api}/abonner`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...nouvel.toJSON(), canal: "tortue" }),
      });
      if (event.oldSubscription) {
        await fetch(`${api}/desabonner`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: event.oldSubscription.endpoint }),
        });
      }
    } catch (erreur) {
      // Au prochain passage sur le site, pwa.js resynchronise l'abonnement.
    }
  })());
});
