// Accès au dépôt par l'API GitHub. Chaque enregistrement est un seul commit (texte et images ensemble).
import { CONFIG, lireLocal, ecrireLocal } from "./outils.js";

const CLE = "tortue-admin-jeton"; // même clé que l'ancienne administration : pas de reconnexion
let jetonSession = "";

export const jeton = () => jetonSession || lireLocal(CLE);
export const jetonMemorise = () => Boolean(lireLocal(CLE));
export function definirJeton(valeur, memoriser) {
  jetonSession = valeur.trim();
  ecrireLocal(CLE, memoriser ? jetonSession : "");
}
export function oublierJeton() {
  jetonSession = "";
  ecrireLocal(CLE, "");
  cache.clear();
}

const BASE = `https://api.github.com/repos/${CONFIG.proprietaire}/${CONFIG.depot}`;

export class ErreurGitHub extends Error {
  constructor(message, statut) { super(message); this.statut = statut; }
}

async function api(chemin, { methode = "GET", corps } = {}) {
  if (!jeton()) throw new ErreurGitHub("Connectez-vous d’abord (page Réglages).", 0);
  const reponse = await fetch(`${BASE}${chemin}`, {
    method: methode,
    cache: "no-store",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${jeton()}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(corps ? { "Content-Type": "application/json" } : {}),
    },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  if (!reponse.ok) {
    let detail = "";
    try { detail = (await reponse.json()).message || ""; } catch { /* corps vide */ }
    const messages = {
      401: "Jeton GitHub invalide ou expiré.",
      403: `Accès refusé par GitHub${detail ? ` (${detail})` : ""}. Vérifiez la permission « Contents : Read and write ».`,
      404: "Élément introuvable, ou jeton sans accès au dépôt.",
    };
    throw new ErreurGitHub(messages[reponse.status] || detail || `Erreur HTTP ${reponse.status}`, reponse.status);
  }
  return reponse.status === 204 ? null : reponse.json();
}

export const base64VersTexte = (valeur) => {
  const binaire = atob(valeur.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(binaire, (c) => c.charCodeAt(0)));
};
export const octetsVersBase64 = (octets) => {
  let binaire = "";
  for (let i = 0; i < octets.length; i += 0x8000) binaire += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(binaire);
};

const cache = new Map(); // sha de blob -> texte (un sha désigne toujours le même contenu)

export async function lireBlob(sha) {
  if (!cache.has(sha)) cache.set(sha, base64VersTexte((await api(`/git/blobs/${sha}`)).content));
  return cache.get(sha);
}

// Tous les fichiers de la branche : Map chemin -> sha
export async function arborescence(ref = CONFIG.branche) {
  const donnees = await api(`/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  return new Map(donnees.tree.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
}

export const DOSSIERS = {
  article: { publie: "articles-data", avenir: "articles-data-avenir" },
  critique: { publie: "critiques-data", avenir: "critiques-data-avenir" },
  vulgarisation: { publie: "vulgarisations-data", avenir: "vulgarisations-data-avenir" },
};

// Tous les articles et critiques, publiés et à venir.
export async function chargerContenus() {
  const fichiers = await arborescence();
  const demandes = [];
  for (const [type, dossiers] of Object.entries(DOSSIERS)) {
    for (const [etat, dossier] of Object.entries(dossiers)) {
      for (const [chemin, sha] of fichiers) {
        const morceaux = chemin.split("/");
        if (morceaux.length !== 2 || morceaux[0] !== dossier || !chemin.endsWith(".json")) continue;
        demandes.push(lireBlob(sha).then((texte) => {
          const slug = morceaux[1].slice(0, -5);
          let donnees = {};
          try { donnees = JSON.parse(texte); } catch { donnees = { titre: `${slug} (fichier illisible)` }; }
          return { type, etat, slug, chemin, sha, donnees };
        }));
      }
    }
  }
  const contenus = await Promise.all(demandes);
  return contenus.sort((a, b) => String(b.donnees.date).localeCompare(String(a.donnees.date)));
}

export async function lireFichier(chemin, ref = CONFIG.branche) {
  const url = `/contents/${chemin.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`;
  try {
    const fichier = await api(url);
    return { sha: fichier.sha, texte: fichier.content ? base64VersTexte(fichier.content) : await lireBlob(fichier.sha) };
  } catch (erreur) {
    if (erreur.statut === 404) return null;
    throw erreur;
  }
}

/* Enregistre plusieurs changements en un commit.
 * changements : [{ chemin, texte } | { chemin, fichier: Blob } | { chemin, supprimer: true }]
 * attendus : { chemin: sha | null } vérifiés avant d'écrire (évite d'écraser une modification faite ailleurs). */
export async function commiter(message, changements, attendus = {}) {
  const entrees = [];
  for (const changement of changements) {
    const entree = { path: changement.chemin, mode: "100644", type: "blob" };
    if (changement.supprimer) entree.sha = null;
    else if (changement.fichier) {
      const octets = new Uint8Array(await changement.fichier.arrayBuffer());
      entree.sha = (await api("/git/blobs", { methode: "POST", corps: { content: octetsVersBase64(octets), encoding: "base64" } })).sha;
    } else entree.content = changement.texte;
    entrees.push(entree);
  }
  // La génération automatique peut commiter en même temps : on réessaie sur la nouvelle tête.
  for (let essai = 1; ; essai += 1) {
    const tete = (await api(`/git/ref/heads/${CONFIG.branche}`)).object.sha;
    const arbreTete = (await api(`/git/commits/${tete}`)).tree.sha;
    const fichiers = await arborescence(tete);
    for (const [chemin, sha] of Object.entries(attendus)) {
      if ((fichiers.get(chemin) || null) !== sha) {
        throw new Error(sha
          ? `« ${chemin} » a changé depuis son chargement. Rouvrez-le avant d’enregistrer.`
          : `« ${chemin} » existe déjà. Choisissez un autre identifiant.`);
      }
    }
    const arbre = await api("/git/trees", { methode: "POST", corps: { base_tree: arbreTete, tree: entrees } });
    const commit = await api("/git/commits", { methode: "POST", corps: { message, tree: arbre.sha, parents: [tete] } });
    try {
      await api(`/git/refs/heads/${CONFIG.branche}`, { methode: "PATCH", corps: { sha: commit.sha } });
      return { commit: commit.sha, fichiers: await arborescence(commit.sha) };
    } catch (erreur) {
      if (erreur.statut !== 422 || essai >= 3) throw erreur;
    }
  }
}

export const historique = (chemin, nombre = 30) => api(
  `/commits?sha=${CONFIG.branche}&per_page=${nombre}${chemin ? `&path=${encodeURIComponent(chemin)}` : ""}`);
export const detailCommit = (sha) => api(`/commits/${sha}`);
export const dernieresGenerations = () => api("/actions/runs?per_page=6");
export const verifierAcces = () => api("");
