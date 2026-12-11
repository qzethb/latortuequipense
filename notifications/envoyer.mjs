// Envoie les notifications push de La Tortue. Lancé par GitHub Actions (voir .github/workflows).
//
//   node envoyer.mjs nouveautes <plan-avant.xml> <plan-apres.xml>
//       compare deux plans du site (sitemap.xml) et notifie les articles et critiques ajoutés ;
//   node envoyer.mjs numero <numeros-avant.json> <numeros-apres.json>
//       compare deux listes de numéros d'Expression et notifie les numéros ajoutés ;
//   node envoyer.mjs message "<titre>" "<texte>" [/chemin-de-la-page] [tortue|expression|tous]
//       envoie un message libre (test, annonce).
//
// Chaque application a son canal : les nouveautés du site vont aux abonnés de La Tortue,
// les nouveaux numéros aux abonnés d'Expression, et à eux seuls.
//
// Variables d'environnement : VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_ENVOI_TOKEN.
// Si l'une manque, le script ne fait rien et le signale : la publication du site n'en dépend jamais.
//
// Les journaux de GitHub Actions sont publics (le dépôt l'est) : on n'y écrit que des nombres,
// jamais une adresse d'abonné.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import webpush from "web-push";
import { CANAUX, normaliserAbonnement } from "./validation.js";

const SITE = "https://latortuequipense.fr";
const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOTIF_PUBLICATION = /^https:\/\/latortuequipense\.fr\/(articles|critiques)\/([a-z0-9][a-z0-9._-]*)\.html$/;
// Au-delà, on regroupe : un import de vingt articles ne doit pas faire vingt notifications.
const MAX_NOTIFICATIONS_SEPAREES = 3;
const TAILLE_LOT = 20;
const DUREE_DE_VIE_S = 24 * 60 * 60;

/* ---- Détection des nouveautés ---------------------------------------------- */

export function adressesDuPlan(xml) {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

export function nouvellesPublications(planAvant, planApres) {
  const avant = new Set(adressesDuPlan(planAvant));
  return adressesDuPlan(planApres).filter((adresse) => !avant.has(adresse) && MOTIF_PUBLICATION.test(adresse));
}

const ENTITES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

export function decoderEntites(texte) {
  return texte.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (tout, code) => {
    if (code[0] === "#") {
      const nombre = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(nombre) && nombre > 0 && nombre <= 0x10ffff ? String.fromCodePoint(nombre) : tout;
    }
    return ENTITES[code.toLowerCase()] ?? tout;
  });
}

export function titreDeLaPage(html) {
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!h1) return "";
  return decoderEntites(h1[1].replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

async function lirePublication(adresse, racine) {
  const [, type, slug] = adresse.match(MOTIF_PUBLICATION);
  const html = await readFile(path.join(racine, type, `${slug}.html`), "utf8");
  return { type, slug, titre: titreDeLaPage(html) || slug };
}

export function construireNotifications(publications) {
  if (publications.length === 0) return [];
  if (publications.length > MAX_NOTIFICATIONS_SEPAREES) {
    return [{ title: "La Tortue", body: `${publications.length} nouvelles publications`, url: "/", tag: "publications" }];
  }
  return publications.map(({ type, slug, titre }) => ({
    title: type === "critiques" ? "La Tortue · Nouvelle critique" : "La Tortue · Nouvel article",
    body: titre,
    url: `/${type}/${slug}.html`,
    tag: `${type}-${slug}`,
  }));
}

export function nouveauxNumeros(listeAvant, listeApres) {
  const identifiants = (texte) => {
    try { return JSON.parse(texte).map((numero) => numero.id); } catch (erreur) { return []; }
  };
  const avant = new Set(identifiants(listeAvant));
  return JSON.parse(listeApres).filter((numero) => !avant.has(numero.id) && /^[a-z0-9][a-z0-9-]*$/i.test(String(numero.id)));
}

export function construireNotificationsNumeros(numeros) {
  return numeros.map(({ id, titre }) => ({
    title: "Expression · Nouveau numéro",
    body: titre || "Un nouveau numéro est en ligne.",
    url: `/expression/?n=${id}`,
    tag: `expression-${id}`,
  }));
}

/* ---- Envoi -------------------------------------------------------------------- */

export async function envoyerATous(notifications, abonnes, { envoi = (...args) => webpush.sendNotification(...args) } = {}) {
  const resultat = { envoyes: 0, echecs: 0, expires: [] };

  for (let i = 0; i < abonnes.length; i += TAILLE_LOT) {
    await Promise.all(abonnes.slice(i, i + TAILLE_LOT).map(async (abonne) => {
      for (const notification of notifications) {
        try {
          await envoi(abonne, JSON.stringify(notification), { TTL: DUREE_DE_VIE_S, urgency: "normal", timeout: 15000 });
          resultat.envoyes += 1;
        } catch (erreur) {
          // 404 et 410 : l'appareil s'est désabonné ou l'abonnement a expiré, il n'existe plus.
          if (erreur && (erreur.statusCode === 404 || erreur.statusCode === 410)) {
            resultat.expires.push(abonne.endpoint);
            break;
          }
          resultat.echecs += 1;
        }
      }
    }));
  }
  return resultat;
}

async function appelerApi(chemin, jeton, options = {}) {
  const reponse = await fetch(`${SITE}/api/push/${chemin}`, {
    ...options,
    headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  if (!reponse.ok) throw new Error(`API des notifications (${chemin}) : réponse ${reponse.status}`);
  return reponse.json();
}

// canal : « tortue », « expression » ou « tous ».
async function recupererAbonnes(jeton, canal) {
  const canaux = canal === "tous" ? CANAUX : [canal];
  const abonnes = [];
  for (const un of canaux) {
    const { abonnes: liste } = await appelerApi(`abonnes?canal=${un}`, jeton);
    abonnes.push(...liste.map(normaliserAbonnement).filter(Boolean));
  }
  return abonnes;
}

async function retirerAbonnements(adresses, jeton) {
  for (let i = 0; i < adresses.length; i += 500) {
    await appelerApi("retirer", jeton, { method: "POST", body: JSON.stringify({ endpoints: adresses.slice(i, i + 500) }) });
  }
}

// GitHub Pages met un moment à publier : on attend que les pages répondent avant de prévenir les lecteurs.
async function attendreMiseEnLigne(adresses, { delaiMaxMs = 8 * 60 * 1000, pauseMs = 15000 } = {}) {
  const fin = Date.now() + delaiMaxMs;
  for (const adresse of adresses) {
    for (;;) {
      try {
        const reponse = await fetch(`${adresse}?verification=${Date.now()}`, { method: "HEAD" });
        if (reponse.ok) break;
      } catch (erreur) { /* réseau : on réessaie */ }
      if (Date.now() > fin) {
        console.warn("Une page n'était toujours pas en ligne après 8 minutes : la notification part quand même.");
        return;
      }
      await new Promise((resolu) => setTimeout(resolu, pauseMs));
    }
  }
}

/* ---- Programme principal --------------------------------------------------- */

export async function principal(argv, env = process.env) {
  const [mode, ...reste] = argv;
  const { VAPID_PUBLIC_KEY: clePublique, VAPID_PRIVATE_KEY: clePrivee, PUSH_ENVOI_TOKEN: jeton } = env;

  if (!clePublique || !clePrivee || !jeton) {
    console.log("Notifications non configurées (secrets absents) : étape ignorée.");
    return 0;
  }

  let notifications;
  let canal = "tortue";
  if (mode === "nouveautes") {
    const [cheminAvant, cheminApres] = reste;
    if (!cheminAvant || !cheminApres) throw new Error("Usage : envoyer.mjs nouveautes <plan-avant.xml> <plan-apres.xml>");
    // Plan « avant » introuvable ou vide : on ne notifie pas tout le site d'un coup par erreur.
    const planAvant = await readFile(cheminAvant, "utf8").catch(() => "");
    if (!planAvant.trim()) {
      console.log("Plan du site précédent introuvable : par prudence, rien n'est envoyé.");
      return 0;
    }
    const adresses = nouvellesPublications(planAvant, await readFile(cheminApres, "utf8"));
    if (!adresses.length) {
      console.log("Aucune nouvelle publication : rien à envoyer.");
      return 0;
    }
    console.log(`${adresses.length} nouvelle(s) publication(s).`);
    const publications = await Promise.all(adresses.map((adresse) => lirePublication(adresse, RACINE)));
    notifications = construireNotifications(publications);
    await attendreMiseEnLigne(adresses);
  } else if (mode === "numero") {
    canal = "expression";
    const [cheminAvant, cheminApres] = reste;
    if (!cheminAvant || !cheminApres) throw new Error("Usage : envoyer.mjs numero <numeros-avant.json> <numeros-apres.json>");
    const listeAvant = await readFile(cheminAvant, "utf8").catch(() => "");
    if (!listeAvant.trim()) {
      console.log("Liste des numéros précédente introuvable : par prudence, rien n'est envoyé.");
      return 0;
    }
    const numeros = nouveauxNumeros(listeAvant, await readFile(cheminApres, "utf8"));
    if (!numeros.length) {
      console.log("Aucun nouveau numéro : rien à envoyer.");
      return 0;
    }
    console.log(`${numeros.length} nouveau(x) numéro(s).`);
    notifications = construireNotificationsNumeros(numeros);
    await attendreMiseEnLigne(numeros.map(({ id }) => `${SITE}/expression/numeros/${id}/page-01.webp`));
  } else if (mode === "message") {
    const [titre, texte, chemin = "/", canalDemande = "tortue"] = reste;
    if (!titre || !texte || !chemin.startsWith("/") || ![...CANAUX, "tous"].includes(canalDemande)) {
      throw new Error("Usage : envoyer.mjs message \"<titre>\" \"<texte>\" [/chemin-de-la-page] [tortue|expression|tous]");
    }
    canal = canalDemande;
    notifications = [{ title: titre, body: texte, url: chemin }];
  } else {
    throw new Error("Mode inconnu : utiliser « nouveautes », « numero » ou « message ».");
  }

  webpush.setVapidDetails(SITE, clePublique, clePrivee);
  const abonnes = await recupererAbonnes(jeton, canal);
  console.log(`${abonnes.length} appareil(s) abonné(s) (canal : ${canal}).`);
  if (!abonnes.length) return 0;

  const resultat = await envoyerATous(notifications, abonnes);
  console.log(`Notifications envoyées : ${resultat.envoyes} ; échecs : ${resultat.echecs} ; abonnements expirés : ${resultat.expires.length}.`);
  if (resultat.expires.length) await retirerAbonnements(resultat.expires, jeton);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (erreur) => { console.error(`Échec de l'envoi : ${erreur.message}`); process.exitCode = 1; },
  );
}
