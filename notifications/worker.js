// Worker Cloudflare : garde la liste des appareils abonnés aux notifications de La Tortue.
// Il ne fait que stocker : l'envoi des notifications est fait par GitHub Actions (envoyer.mjs).
//
// Adresses (même domaine que le site, donc pas de CORS) :
//   POST /api/push/abonner      { endpoint, keys, canal }   depuis le site (canal : « tortue » ou « expression »)
//   POST /api/push/desabonner   { endpoint }                depuis le site
//   GET  /api/push/abonnes[?canal=expression]               réservé à GitHub Actions (jeton)
//   POST /api/push/retirer      { endpoints: [...] }        réservé à GitHub Actions (jeton)
//
// Stockage : Workers KV, une entrée par appareil. La clé est l'empreinte (SHA-256) de l'adresse
// du service de notification ; l'abonnement lui-même est rangé dans les métadonnées de l'entrée,
// ce qui permet de tout relire avec une seule requête de liste.
import { canalValide, hotePushAutorise, normaliserAbonnement } from "./validation.js";

const PREFIXE = "/api/push/";
const TAILLE_MAX_CORPS = 4096;
const TAILLE_MAX_METADONNEES = 1000; // limite de KV : 1024 octets
const MAX_RETRAITS = 500;

const reponseJson = (donnees, statut = 200) => new Response(JSON.stringify(donnees), {
  status: statut,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});

const erreur = (message, statut) => reponseJson({ erreur: message }, statut);

async function empreinte(texte) {
  const condense = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(condense)].map((octet) => octet.toString(16).padStart(2, "0")).join("");
}

// Comparaison en temps constant : on compare les empreintes, de longueur identique.
async function jetonValide(requete, env) {
  const attendu = env.ENVOI_TOKEN;
  if (typeof attendu !== "string" || attendu.length < 24) return false; // jeton absent ou trop court : accès fermé
  const recu = (requete.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const [a, b] = await Promise.all([empreinte(recu), empreinte(attendu)]);
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function origineAutorisee(requete, env) {
  const origine = requete.headers.get("Origin");
  const autorisees = (env.ORIGINES_AUTORISEES || "https://latortuequipense.fr").split(",").map((o) => o.trim());
  return Boolean(origine) && autorisees.includes(origine);
}

async function lireJson(requete) {
  if (!(requete.headers.get("Content-Type") || "").includes("application/json")) return null;
  const texte = await requete.text();
  if (texte.length > TAILLE_MAX_CORPS) return null;
  try {
    return JSON.parse(texte);
  } catch (e) {
    return null;
  }
}

async function abonner(requete, env) {
  const corps = await lireJson(requete);
  const abonnement = normaliserAbonnement(corps);
  if (!abonnement) return erreur("Abonnement invalide.", 400);
  // Sans canal (anciennes pages), c'est La Tortue.
  const canal = corps.canal === undefined ? "tortue" : corps.canal;
  if (!canalValide(canal)) return erreur("Canal inconnu.", 400);

  const metadonnees = {
    canal,
    endpoint: abonnement.endpoint,
    p256dh: abonnement.keys.p256dh,
    auth: abonnement.keys.auth,
    depuis: new Date().toISOString().slice(0, 10),
  };
  if (JSON.stringify(metadonnees).length > TAILLE_MAX_METADONNEES) return erreur("Abonnement trop volumineux.", 413);

  const cle = await empreinte(abonnement.endpoint);
  // Les écritures sont comptées (1 000 par jour sur l'offre gratuite) : on n'écrit que si quelque chose change.
  const existant = await env.ABONNES.getWithMetadata(cle);
  const meta = existant.metadata;
  if (existant.value !== null && meta && meta.p256dh === metadonnees.p256dh && meta.auth === metadonnees.auth && meta.canal === canal) {
    return reponseJson({ ok: true, nouveau: false });
  }
  await env.ABONNES.put(cle, "1", { metadata: metadonnees });
  return reponseJson({ ok: true, nouveau: true }, 201);
}

async function desabonner(requete, env) {
  const corps = await lireJson(requete);
  if (!corps || typeof corps.endpoint !== "string" || !hotePushAutorise(corps.endpoint)) {
    return erreur("Adresse invalide.", 400);
  }
  await env.ABONNES.delete(await empreinte(corps.endpoint));
  return reponseJson({ ok: true });
}

async function lister(env, canal) {
  const abonnes = [];
  let curseur;
  do {
    const page = await env.ABONNES.list({ cursor: curseur, limit: 1000 });
    for (const { metadata } of page.keys) {
      // Un abonnement sans canal date d'avant les canaux : c'est La Tortue.
      const canalAbonne = metadata && (metadata.canal || "tortue");
      if (metadata && metadata.endpoint && (!canal || canalAbonne === canal)) {
        abonnes.push({ canal: canalAbonne, endpoint: metadata.endpoint, keys: { p256dh: metadata.p256dh, auth: metadata.auth } });
      }
    }
    curseur = page.list_complete ? undefined : page.cursor;
  } while (curseur);
  return reponseJson({ nombre: abonnes.length, abonnes });
}

// Appelé par le script d'envoi pour les appareils dont l'abonnement a expiré (le service répond 404 ou 410).
async function retirer(requete, env) {
  const corps = await lireJson(requete);
  const adresses = corps && Array.isArray(corps.endpoints) ? corps.endpoints : null;
  if (!adresses || adresses.length > MAX_RETRAITS) return erreur("Liste invalide.", 400);
  let retires = 0;
  for (const adresse of adresses) {
    if (typeof adresse !== "string" || !hotePushAutorise(adresse)) continue;
    await env.ABONNES.delete(await empreinte(adresse));
    retires += 1;
  }
  return reponseJson({ ok: true, retires });
}

export default {
  async fetch(requete, env) {
    const url = new URL(requete.url);
    if (!url.pathname.startsWith(PREFIXE)) return erreur("Introuvable.", 404);
    const action = url.pathname.slice(PREFIXE.length);

    try {
      switch (action) {
        case "abonner":
        case "desabonner":
          if (requete.method !== "POST") return erreur("Méthode non autorisée.", 405);
          if (!origineAutorisee(requete, env)) return erreur("Origine non autorisée.", 403);
          return action === "abonner" ? await abonner(requete, env) : await desabonner(requete, env);

        case "abonnes":
          if (requete.method !== "GET") return erreur("Méthode non autorisée.", 405);
          if (!(await jetonValide(requete, env))) return erreur("Accès refusé.", 401);
          {
            const canal = url.searchParams.get("canal") || undefined;
            if (canal !== undefined && !canalValide(canal)) return erreur("Canal inconnu.", 400);
            return await lister(env, canal);
          }

        case "retirer":
          if (requete.method !== "POST") return erreur("Méthode non autorisée.", 405);
          if (!(await jetonValide(requete, env))) return erreur("Accès refusé.", 401);
          return await retirer(requete, env);

        default:
          return erreur("Introuvable.", 404);
      }
    } catch (e) {
      console.error("Erreur du Worker de notifications :", e && e.message);
      return erreur("Erreur interne.", 500);
    }
  },
};
