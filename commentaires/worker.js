// Worker Cloudflare : commentaires de La Tortue (articles, critiques) et d'Expression (numéros).
//
// Adresses (même domaine que le site, donc pas de CORS) :
//   GET  /api/commentaires/liste?page=articles/le-hussard   commentaires publiés d'une page (public)
//   POST /api/commentaires/ajouter  { page, pseudo, texte, site, ouvert }   dépôt d'un commentaire (public)
//   GET  /api/commentaires/role                              rôle de la clé de modération
//   GET  /api/commentaires/moderation?statut=attente         commentaires à modérer (clé de modération)
//   POST /api/commentaires/decision { id, action }           publier / refuser / supprimer (clé de modération)
//
// Règles :
//  - Tout commentaire est relu avant publication (statut « attente »).
//  - Deux clés de modération : ADMIN_TORTUE_TOKEN modère La Tortue ET Expression ;
//    ADMIN_EXPRESSION_TOKEN ne modère qu'Expression et ne voit rien du reste.
//  - Aucune adresse électronique n'est demandée. L'adresse IP n'est jamais gardée : seule une empreinte
//    salée (SEL_IP) sert à limiter le spam, pendant 24 h au plus.

const PREFIXE = "/api/commentaires/";
const TAILLE_MAX_CORPS = 8192;

export const REGLES = {
  pseudoMin: 2,
  pseudoMax: 40,
  texteMin: 2,
  texteMax: 1500,
  liensMax: 2,
  parPageMax: 300,       // commentaires en attente ou publiés, par page
  delaiMinMs: 3000,      // temps minimal passé sur le formulaire
  delaiMaxMs: 24 * 60 * 60 * 1000,
  parDixMinutes: 3,      // par adresse
  parJour: 10,
  listeModeration: 200,
};

const MOTIF_PAGE = /^(?:(?:articles|critiques)\/[a-z0-9][a-z0-9-]{0,100}|expression\/[a-z0-9][a-z0-9-]{0,30})$/;
const MOTIF_LIEN = /(?:https?:\/\/|www\.)\S+/gi;
const STATUTS = ["attente", "publie", "refuse"];
const ACTIONS = { publier: "publie", refuser: "refuse" };

const reponseJson = (donnees, statut = 200) => new Response(JSON.stringify(donnees), {
  status: statut,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const erreur = (message, statut) => reponseJson({ erreur: message }, statut);

export const espaceDe = (page) => (page.startsWith("expression/") ? "expression" : "tortue");

async function empreinte(texte) {
  const condense = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(condense)].map((octet) => octet.toString(16).padStart(2, "0")).join("");
}

// Comparaison en temps constant : on compare les empreintes, de longueur identique.
async function egal(recu, attendu) {
  if (typeof attendu !== "string" || attendu.length < 24) return false; // clé absente ou trop courte : accès fermé
  const [a, b] = await Promise.all([empreinte(recu), empreinte(attendu)]);
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

// Le rôle qui correspond à la clé de la requête, ou null.
export async function roleDe(requete, env) {
  const recu = (requete.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!recu) return null;
  if (await egal(recu, env.ADMIN_TORTUE_TOKEN)) return { nom: "tortue", espaces: ["tortue", "expression"] };
  if (await egal(recu, env.ADMIN_EXPRESSION_TOKEN)) return { nom: "expression", espaces: ["expression"] };
  return null;
}

async function lireJson(requete) {
  const texte = await requete.text();
  if (texte.length > TAILLE_MAX_CORPS) return null;
  try { return JSON.parse(texte); } catch (e) { return null; }
}

const origineAutorisee = (requete, env) => {
  const origine = requete.headers.get("Origin");
  const permises = String(env.ORIGINES_AUTORISEES || "").split(",").map((o) => o.trim()).filter(Boolean);
  return Boolean(origine) && permises.includes(origine);
};

// Nettoie un texte saisi : retire les caractères de contrôle, normalise les espaces.
export function nettoyer(texte, { lignes }) {
  let t = String(texte ?? "").normalize("NFC").replace(/\r\n?/g, "\n");
  t = t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, "");
  if (lignes) t = t.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");
  else t = t.replace(/\s+/g, " ");
  return t.trim();
}

/* ---- Stockage D1 ---------------------------------------------------------- */

export function stockageD1(base) {
  return {
    async compterPage(page) {
      const ligne = await base.prepare("SELECT COUNT(*) AS n FROM commentaires WHERE page = ? AND statut IN ('attente','publie')").bind(page).first();
      return ligne ? ligne.n : 0;
    },
    async compterLimite(h, depuis) {
      const ligne = await base.prepare("SELECT COUNT(*) AS n FROM limites WHERE h = ? AND t > ?").bind(h, depuis).first();
      return ligne ? ligne.n : 0;
    },
    async noterLimite(h, t) {
      await base.batch([
        base.prepare("DELETE FROM limites WHERE t < ?").bind(t - 24 * 60 * 60 * 1000),
        base.prepare("INSERT INTO limites (h, t) VALUES (?, ?)").bind(h, t),
      ]);
    },
    async ajouter({ page, espace, pseudo, texte, cree }) {
      await base.prepare("INSERT INTO commentaires (page, espace, pseudo, texte, statut, cree) VALUES (?, ?, ?, ?, 'attente', ?)")
        .bind(page, espace, pseudo, texte, cree).run();
    },
    async publies(page) {
      const { results } = await base.prepare("SELECT id, pseudo, texte, cree FROM commentaires WHERE page = ? AND statut = 'publie' ORDER BY cree ASC LIMIT 300")
        .bind(page).all();
      return results || [];
    },
    async lister(espaces, statut) {
      const marques = espaces.map(() => "?").join(",");
      const filtre = statut === "tous" ? "" : " AND statut = ?";
      const { results } = await base.prepare(
        `SELECT id, page, espace, pseudo, texte, statut, cree FROM commentaires WHERE espace IN (${marques})${filtre} ORDER BY cree DESC LIMIT ${REGLES.listeModeration}`,
      ).bind(...espaces, ...(statut === "tous" ? [] : [statut])).all();
      return results || [];
    },
    async decompte(espaces) {
      const marques = espaces.map(() => "?").join(",");
      const { results } = await base.prepare(`SELECT statut, COUNT(*) AS n FROM commentaires WHERE espace IN (${marques}) GROUP BY statut`).bind(...espaces).all();
      const total = { attente: 0, publie: 0, refuse: 0 };
      for (const ligne of results || []) total[ligne.statut] = ligne.n;
      return total;
    },
    async trouver(id) {
      return base.prepare("SELECT id, espace, statut FROM commentaires WHERE id = ?").bind(id).first();
    },
    async changerStatut(id, statut) {
      await base.prepare("UPDATE commentaires SET statut = ? WHERE id = ?").bind(statut, id).run();
    },
    async supprimer(id) {
      await base.prepare("DELETE FROM commentaires WHERE id = ?").bind(id).run();
    },
  };
}

/* ---- La page existe-t-elle sur le site ? ------------------------------------- */

// Évite que des robots remplissent la base de commentaires sur des pages qui n'existent pas.
export async function pageExisteSurLeSite(page, env) {
  const site = String(env.SITE || "").replace(/\/$/, "");
  if (!site) return false;
  try {
    if (page.startsWith("expression/")) {
      const reponse = await fetch(`${site}/expression/numeros.json`, { cf: { cacheTtl: 300 } });
      if (!reponse.ok) return false;
      const numeros = await reponse.json();
      return Array.isArray(numeros) && numeros.some((numero) => `expression/${numero.id}` === page);
    }
    const reponse = await fetch(`${site}/${page}.html`, { method: "HEAD", cf: { cacheTtl: 300 } });
    return reponse.ok;
  } catch (e) {
    return false;
  }
}

/* ---- Routes ------------------------------------------------------------------ */

export function creerGestionnaire({ stockage, maintenant = Date.now, pageExiste = pageExisteSurLeSite } = {}) {
  const base = (env) => stockage || stockageD1(env.BASE);

  async function liste(requete, env) {
    const page = new URL(requete.url).searchParams.get("page") || "";
    if (!MOTIF_PAGE.test(page)) return erreur("Page inconnue.", 400);
    return reponseJson({ commentaires: await base(env).publies(page) });
  }

  async function ajouter(requete, env) {
    if (!origineAutorisee(requete, env)) return erreur("Origine refusée.", 403);
    const corps = await lireJson(requete);
    if (!corps || typeof corps !== "object") return erreur("Requête invalide.", 400);

    // Piège à robots : ce champ est caché, un humain ne le remplit jamais. On répond « ok » sans rien garder.
    if (typeof corps.site === "string" && corps.site.trim() !== "") return reponseJson({ ok: true, attente: true }, 202);

    const page = String(corps.page || "");
    if (!MOTIF_PAGE.test(page)) return erreur("Page inconnue.", 400);

    const pseudo = nettoyer(corps.pseudo, { lignes: false });
    const texte = nettoyer(corps.texte, { lignes: true });
    if (pseudo.length < REGLES.pseudoMin || pseudo.length > REGLES.pseudoMax) {
      return erreur(`Le pseudo doit faire entre ${REGLES.pseudoMin} et ${REGLES.pseudoMax} caractères.`, 400);
    }
    if (texte.length < REGLES.texteMin || texte.length > REGLES.texteMax) {
      return erreur(`Le commentaire doit faire entre ${REGLES.texteMin} et ${REGLES.texteMax} caractères.`, 400);
    }
    if ((texte.match(MOTIF_LIEN) || []).length + (pseudo.match(MOTIF_LIEN) || []).length > REGLES.liensMax) {
      return erreur(`Les commentaires ne peuvent pas contenir plus de ${REGLES.liensMax} liens.`, 400);
    }

    const maintenantMs = maintenant();
    const attente = maintenantMs - Number(corps.ouvert);
    if (!Number.isFinite(attente) || attente < REGLES.delaiMinMs || attente > REGLES.delaiMaxMs) {
      return erreur("Veuillez patienter quelques secondes avant d’envoyer, ou recharger la page.", 429);
    }

    const stock = base(env);
    const adresse = requete.headers.get("CF-Connecting-IP") || "inconnue";
    const h = await empreinte(`${env.SEL_IP || ""}|${adresse}`);
    if (await stock.compterLimite(h, maintenantMs - 10 * 60 * 1000) >= REGLES.parDixMinutes
      || await stock.compterLimite(h, maintenantMs - 24 * 60 * 60 * 1000) >= REGLES.parJour) {
      return erreur("Trop de commentaires envoyés récemment. Réessayez plus tard.", 429);
    }

    if (await stock.compterPage(page) >= REGLES.parPageMax) return erreur("Les commentaires sont complets pour cette page.", 409);
    if (!(await pageExiste(page, env))) return erreur("Page inconnue.", 404);

    await stock.noterLimite(h, maintenantMs);
    await stock.ajouter({ page, espace: espaceDe(page), pseudo, texte, cree: maintenantMs });
    return reponseJson({ ok: true, attente: true }, 201);
  }

  async function role(requete, env) {
    const r = await roleDe(requete, env);
    if (!r) return erreur("Accès refusé.", 401);
    return reponseJson({ role: r.nom, espaces: r.espaces });
  }

  async function moderation(requete, env) {
    const r = await roleDe(requete, env);
    if (!r) return erreur("Accès refusé.", 401);
    const statut = new URL(requete.url).searchParams.get("statut") || "attente";
    if (statut !== "tous" && !STATUTS.includes(statut)) return erreur("Statut inconnu.", 400);
    const stock = base(env);
    return reponseJson({
      role: r.nom,
      espaces: r.espaces,
      decompte: await stock.decompte(r.espaces),
      commentaires: await stock.lister(r.espaces, statut),
    });
  }

  async function decision(requete, env) {
    const r = await roleDe(requete, env);
    if (!r) return erreur("Accès refusé.", 401);
    const corps = await lireJson(requete);
    const id = Number(corps && corps.id);
    const action = corps && corps.action;
    if (!Number.isInteger(id) || id < 1 || !(action === "supprimer" || action in ACTIONS)) return erreur("Requête invalide.", 400);

    const stock = base(env);
    const commentaire = await stock.trouver(id);
    // Hors de son espace, un modérateur ne doit même pas savoir que le commentaire existe.
    if (!commentaire || !r.espaces.includes(commentaire.espace)) return erreur("Commentaire introuvable.", 404);

    if (action === "supprimer") await stock.supprimer(id);
    else await stock.changerStatut(id, ACTIONS[action]);
    return reponseJson({ ok: true });
  }

  return async function gerer(requete, env) {
    const url = new URL(requete.url);
    if (!url.pathname.startsWith(PREFIXE)) return erreur("Adresse inconnue.", 404);
    const chemin = url.pathname.slice(PREFIXE.length);
    try {
      if (chemin === "liste" && requete.method === "GET") return await liste(requete, env);
      if (chemin === "ajouter" && requete.method === "POST") return await ajouter(requete, env);
      if (chemin === "role" && requete.method === "GET") return await role(requete, env);
      if (chemin === "moderation" && requete.method === "GET") return await moderation(requete, env);
      if (chemin === "decision" && requete.method === "POST") {
        if (!origineAutorisee(requete, env)) return erreur("Origine refusée.", 403);
        return await decision(requete, env);
      }
      return erreur("Adresse ou méthode inconnue.", 404);
    } catch (e) {
      // Aucun détail technique vers l'extérieur, et surtout aucun contenu de commentaire dans les journaux.
      console.error("Commentaires : erreur interne.", e && e.name);
      return erreur("Erreur interne.", 500);
    }
  };
}

const gerer = creerGestionnaire();
export default { fetch: (requete, env) => gerer(requete, env) };
