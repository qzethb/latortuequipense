// Worker Cloudflare : commentaires de La Tortue (articles, critiques) et d'Expression (numéros).
//
// Adresses (même domaine que le site, donc pas de CORS) :
//   GET  /api/commentaires/liste?page=articles/le-hussard   commentaires publiés d'une page (public)
//   POST /api/commentaires/ajouter  { page, pseudo, texte, site, ouvert }   dépôt d'un commentaire (public)
//   GET  /api/commentaires/attente                           nombre de commentaires en attente, par espace (public, sans texte)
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
const TAILLE_MAX_CORPS = 16384; // octets ; la lecture est interrompue au-delà, sans tout charger en mémoire

export const REGLES = {
  pseudoMin: 2,
  pseudoMax: 40,
  texteMin: 2,
  texteMax: 1500,
  liensMax: 2,
  parPageMax: 300,       // commentaires en attente ou publiés, par page
  attenteParPageMax: 60, // commentaires en attente, par page : un robot ne peut pas saturer une page
  attenteMax: 400,       // commentaires en attente, au total
  delaiMinMs: 3000,      // temps minimal passé sur le formulaire
  delaiMaxMs: 24 * 60 * 60 * 1000,
  parDixMinutes: 3,      // par adresse
  parJour: 10,
  listeModeration: 200,
};

const MOTIF_PAGE = /^(?:(?:articles|critiques)\/[a-z0-9][a-z0-9-]{0,100}|expression\/[a-z0-9][a-z0-9-]{0,30})$/;
const STATUTS = ["attente", "publie", "refuse"];
const ACTIONS = { publier: "publie", refuser: "refuse" };

// Liens : adresses complètes, « www. », adresses de courriel et noms de domaine nus (« casino.ru/promo »).
const MOTIF_LIEN = new RegExp(
  "(?:\\b[a-z][a-z0-9+.-]{1,15}:\\/\\/|\\bwww\\.)\\S+"
  + "|[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+"
  + "|\\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:com|net|org|info|biz|io|co|me|fr|de|uk|ru|cn|xyz|top|club|online|site|shop|store|app|dev|live|vip|link|click|tk|ml|ga|cf|gq|ly|gl|cc|tv|ws|to|pw|icu|buzz|today|space|website|tech|cloud|ai|bet|casino|porn|xxx|sex|adult)\\b(?:\\/\\S*)?",
  "gi",
);

// Code et balises : le site n'affiche jamais un commentaire comme du HTML (textContent), mais on ne garde
// pas non plus ces textes en base ni sous les yeux des modérateurs.
const MOTIF_CODE = new RegExp(
  "<\\s*\\/?\\s*(?:script|style|iframe|frame|frameset|object|embed|applet|img|image|svg|math|link|meta|base|form|input|button|textarea|select|option|body|html|head|title|a|b|i|u|p|div|span|br|hr|center|font|table|tr|td|th|ul|ol|li|h[1-6]|video|audio|source|track|canvas|details|summary|dialog|marquee|template|slot|noscript|xml|xss|portal|picture|map|area|label|fieldset|legend|nav|section|article|header|footer|main|aside|pre|code|em|strong|small|sub|sup|s|q|blockquote)\\b"
  + "|<\\s*[!?]"
  + "|\\b(?:javascript|vbscript|livescript)\\s*:"
  + "|\\bdata\\s*:\\s*(?:text|application|image)\\/",
  "i",
);

// Pseudos réservés : ceux qui feraient passer un lecteur pour l'équipe ou pour un modérateur.
const CONFUSABLES = {
  "а": "a", "в": "b", "е": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p", "с": "c", "т": "t", "у": "y", "х": "x",
  "і": "i", "ј": "j", "ѕ": "s", "α": "a", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u",
  "χ": "x", "ı": "i", "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i", "|": "l",
};
const RESERVES_CONTIENT = ["admin", "moderat", "redaction", "latortue", "tortuequipense", "officiel", "equipedela"];
const RESERVES_EXACT = ["tortue", "expression", "equipe", "staff", "journalexpression", "expressionsciencespo", "sciencespo", "sciencespoaix", "journal"];

export function pseudoReserve(pseudo) {
  const base = pseudo.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  for (const ambigu of ["i", "l"]) { // « 1 » peut se lire « i » ou « l »
    const lu = [...base].map((c) => (c === "1" ? ambigu : (CONFUSABLES[c] ?? c))).join("").replace(/[^a-z]/g, "");
    if (RESERVES_EXACT.includes(lu) || RESERVES_CONTIENT.some((mot) => lu.includes(mot))) return true;
  }
  return false;
}

// Réponses : jamais mises en cache, jamais interprétées comme autre chose que du JSON, jamais dans un cadre.
const ENTETES_SECURITE = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const reponseJson = (donnees, statut = 200) => new Response(JSON.stringify(donnees), {
  status: statut,
  headers: ENTETES_SECURITE,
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

// Lit un corps JSON de taille limitée : refus immédiat d'après Content-Length, et lecture interrompue
// dès que la limite est dépassée (un corps énorme n'est jamais chargé en entier).
async function lireJson(requete) {
  if (!/^application\/json\b/i.test(requete.headers.get("Content-Type") || "")) return null;
  const annonce = Number(requete.headers.get("Content-Length"));
  if (Number.isFinite(annonce) && annonce > TAILLE_MAX_CORPS) return null;
  if (!requete.body) return null;
  const lecteur = requete.body.getReader();
  const morceaux = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    total += value.byteLength;
    if (total > TAILLE_MAX_CORPS) { await lecteur.cancel(); return null; }
    morceaux.push(value);
  }
  const octets = new Uint8Array(total);
  let decalage = 0;
  for (const morceau of morceaux) { octets.set(morceau, decalage); decalage += morceau.byteLength; }
  try {
    const donnees = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(octets));
    return donnees && typeof donnees === "object" && !Array.isArray(donnees) ? donnees : null;
  } catch (e) {
    return null;
  }
}

const origineAutorisee = (requete, env) => {
  const origine = requete.headers.get("Origin");
  const permises = String(env.ORIGINES_AUTORISEES || "").split(",").map((o) => o.trim()).filter(Boolean);
  return Boolean(origine) && permises.includes(origine);
};

// Caractères retirés : contrôles, formats invisibles (sens de lecture, largeur nulle, « tags » Unicode),
// usage privé, demi-paires, et les « espaces » faits de signes visibles mais vides (U+3164, braille vide…).
const A_RETIRER = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}­ᅟᅠㅤﾠ⠀᠎͏︀-︎\u{E0100}-\u{E01EF}]/gu;
// Un liant de largeur nulle (U+200D) n'est gardé qu'entre deux emojis (familles, métiers, drapeaux composés).
const LIANT_ISOLE = /(?<![\p{Extended_Pictographic}️\p{Emoji_Modifier}])‍|‍(?![\p{Extended_Pictographic}])/gu;

// Nettoie un texte saisi : retire les caractères invisibles ou de contrôle, limite les accents empilés,
// normalise les espaces. Accepte uniquement du texte : tout le reste devient une chaîne vide.
export function nettoyer(texte, { lignes }) {
  if (typeof texte !== "string") return "";
  let t = texte.normalize("NFC").replace(/\r\n?/g, "\n").replace(/\t/g, " ");
  t = t.replace(A_RETIRER, (c) => (c === "\n" || c === "‍" ? c : ""));
  t = t.replace(LIANT_ISOLE, "");
  t = t.replace(/(\p{M}{3})\p{M}+/gu, "$1");
  if (lignes) t = t.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");
  else t = t.replace(/\s+/g, " ");
  return t.trim();
}

// Clé de comparaison de deux commentaires : sans accents, sans casse, sans ponctuation ni espaces.
export const cleDoublon = (t) => String(t).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Nombre de signes « lisibles » : lettres, chiffres, emojis. Évite les pseudos faits de ponctuation ou de vide.
export const lisibles = (t) => (t.match(/[\p{L}\p{N}\p{Extended_Pictographic}]/gu) || []).length;

/* ---- Stockage D1 ---------------------------------------------------------- */

export function stockageD1(base) {
  return {
    async compterPage(page) {
      const ligne = await base.prepare("SELECT COUNT(*) AS n FROM commentaires WHERE page = ? AND statut IN ('attente','publie')").bind(page).first();
      return ligne ? ligne.n : 0;
    },
    async compterPageAttente(page) {
      const ligne = await base.prepare("SELECT COUNT(*) AS n FROM commentaires WHERE page = ? AND statut = 'attente'").bind(page).first();
      return ligne ? ligne.n : 0;
    },
    async attenteParEspace() {
      const { results } = await base.prepare("SELECT espace, COUNT(*) AS n FROM commentaires WHERE statut = 'attente' GROUP BY espace").all();
      const total = { tortue: 0, expression: 0 };
      for (const ligne of results || []) if (ligne.espace in total) total[ligne.espace] = ligne.n;
      return total;
    },
    async compterAttente() {
      const ligne = await base.prepare("SELECT COUNT(*) AS n FROM commentaires WHERE statut = 'attente'").first();
      return ligne ? ligne.n : 0;
    },
    async existeDoublon(page, texte) {
      // La comparaison se fait ici et non en SQL : lower() de la base ne connaît que l'ASCII (« É » ≠ « é »).
      const { results } = await base.prepare("SELECT texte FROM commentaires WHERE page = ? AND statut IN ('attente','publie') LIMIT 400").bind(page).all();
      const cle = cleDoublon(texte);
      return (results || []).some((ligne) => cleDoublon(ligne.texte) === cle);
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

    // Seuls des textes sont acceptés : un objet ou un tableau ne devient jamais « [object Object] ».
    if (typeof corps.page !== "string" || typeof corps.pseudo !== "string" || typeof corps.texte !== "string") {
      return erreur("Requête invalide.", 400);
    }
    const page = corps.page;
    if (!MOTIF_PAGE.test(page)) return erreur("Page inconnue.", 400);

    const pseudo = nettoyer(corps.pseudo, { lignes: false });
    const texte = nettoyer(corps.texte, { lignes: true });
    if (pseudo.length < REGLES.pseudoMin || pseudo.length > REGLES.pseudoMax || lisibles(pseudo) < REGLES.pseudoMin) {
      return erreur(`Le pseudo doit faire entre ${REGLES.pseudoMin} et ${REGLES.pseudoMax} caractères, dont au moins deux lettres ou chiffres.`, 400);
    }
    if (texte.length < REGLES.texteMin || texte.length > REGLES.texteMax || lisibles(texte) < 1) {
      return erreur(`Le commentaire doit faire entre ${REGLES.texteMin} et ${REGLES.texteMax} caractères.`, 400);
    }
    if (pseudoReserve(pseudo)) return erreur("Ce pseudo est réservé à l’équipe. Choisissez-en un autre.", 400);
    if (MOTIF_CODE.test(pseudo) || MOTIF_CODE.test(texte)) return erreur("Le commentaire ne peut pas contenir de code ni de balises.", 400);
    if ((pseudo.match(MOTIF_LIEN) || []).length > 0) return erreur("Le pseudo ne peut pas contenir de lien.", 400);
    if ((texte.match(MOTIF_LIEN) || []).length > REGLES.liensMax) {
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
    const dixMinutes = maintenantMs - 10 * 60 * 1000;
    const unJour = maintenantMs - 24 * 60 * 60 * 1000;
    const tropEnvoye = "Trop de commentaires envoyés récemment. Réessayez plus tard.";
    // Un envoi refusé pour cause de limite n'écrit rien en base : on ne peut pas épuiser le quota d'écriture en insistant.
    if (await stock.compterLimite(h, dixMinutes) >= REGLES.parDixMinutes || await stock.compterLimite(h, unJour) >= REGLES.parJour) {
      return erreur(tropEnvoye, 429);
    }

    if (await stock.compterPage(page) >= REGLES.parPageMax) return erreur("Les commentaires sont complets pour cette page.", 409);
    if (await stock.compterPageAttente(page) >= REGLES.attenteParPageMax || await stock.compterAttente() >= REGLES.attenteMax) {
      return erreur("Beaucoup de commentaires attendent d’être relus. Réessayez un peu plus tard.", 409);
    }
    if (await stock.existeDoublon(page, texte)) return erreur("Ce commentaire a déjà été envoyé sur cette page.", 409);
    if (!(await pageExiste(page, env))) return erreur("Page inconnue.", 404);

    // On note l'envoi, puis on recompte : si des requêtes simultanées ont toutes passé la vérification
    // ci-dessus, seules les premières sont gardées.
    await stock.noterLimite(h, maintenantMs);
    if (await stock.compterLimite(h, dixMinutes) > REGLES.parDixMinutes || await stock.compterLimite(h, unJour) > REGLES.parJour) {
      return erreur(tropEnvoye, 429);
    }
    await stock.ajouter({ page, espace: espaceDe(page), pseudo, texte, cree: maintenantMs });
    return reponseJson({ ok: true, attente: true }, 201);
  }

  // Public, uniquement des nombres : sert à prévenir l'équipe qu'il y a des commentaires à relire.
  async function attente(requete, env) {
    return reponseJson({ attente: await base(env).attenteParEspace() });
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
    const id = corps && corps.id;
    const action = corps && corps.action;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1
      || typeof action !== "string" || !(action === "supprimer" || Object.hasOwn(ACTIONS, action))) {
      return erreur("Requête invalide.", 400);
    }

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
      if (chemin === "attente" && requete.method === "GET") return await attente(requete, env);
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
