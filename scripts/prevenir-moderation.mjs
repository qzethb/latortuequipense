// Prévient quand des commentaires attendent d'être relus (voir prevenir-moderation-logique.mjs pour le principe).
// Lancé par .github/workflows/prevenir-moderation.yml. Sans GITHUB_TOKEN, affiche seulement la décision.
import { TITRE, corps, decider, lireAttente, texteRelance, titre } from "./prevenir-moderation-logique.mjs";

const API_ATTENTE = process.env.API_ATTENTE || "https://latortuequipense.fr/api/commentaires/attente";
const JETON = process.env.GITHUB_TOKEN || "";
const DEPOT = process.env.GITHUB_REPOSITORY || "qzethb/latortuequipense";
const PROPRIETAIRE = process.env.GITHUB_REPOSITORY_OWNER || DEPOT.split("/")[0];
const MENTION = `@${PROPRIETAIRE}`; // notifie le propriétaire du dépôt

const avertir = (message) => console.log(`::warning::${message}`);

async function lireCompteur() {
  const reponse = await fetch(API_ATTENTE, { headers: { Accept: "application/json", "User-Agent": "tortue-prevenir-moderation" }, signal: AbortSignal.timeout(15000) });
  if (!reponse.ok) throw new Error(`le compteur répond ${reponse.status}`);
  const attente = lireAttente(await reponse.json());
  if (!attente) throw new Error("réponse du compteur inattendue");
  return attente;
}

const github = async (chemin, { methode = "GET", corps: donnees } = {}) => {
  const reponse = await fetch(`https://api.github.com/repos/${DEPOT}${chemin}`, {
    method: methode,
    headers: {
      Authorization: `Bearer ${JETON}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "tortue-prevenir-moderation",
      ...(donnees ? { "Content-Type": "application/json" } : {}),
    },
    body: donnees ? JSON.stringify(donnees) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const json = await reponse.json().catch(() => null);
  return { statut: reponse.status, json };
};

// L'alerte ouverte, créée par ce robot (jamais une alerte ouverte par quelqu'un d'autre sous le même titre).
async function alerteOuverte() {
  const { statut, json } = await github("/issues?state=open&per_page=100");
  if (statut !== 200 || !Array.isArray(json)) throw new Error(`liste des alertes : ${statut}`);
  return json.find((i) => !i.pull_request && i.user && i.user.login === "github-actions[bot]" && String(i.title).startsWith(TITRE)) || null;
}

async function main() {
  let attente;
  try {
    attente = await lireCompteur();
  } catch (e) {
    // Une panne passagère ne doit pas déclencher une cascade d'e-mails d'échec : on signale et on s'arrête.
    avertir(`Compteur de commentaires indisponible : ${e.message}`);
    return;
  }

  if (!JETON) {
    console.log(`Sans jeton GitHub : simple vérification. En attente : ${JSON.stringify(attente)}`);
    return;
  }

  const issue = await alerteOuverte();
  const { action } = decider({ attente, issue });
  console.log(`En attente : La Tortue ${attente.tortue}, Expression ${attente.expression} → ${action}`);

  if (action === "creer") {
    let r = await github("/issues", { methode: "POST", corps: { title: titre(attente), body: corps(attente, { mention: MENTION }), assignees: [PROPRIETAIRE] } });
    if (r.statut === 422) r = await github("/issues", { methode: "POST", corps: { title: titre(attente), body: corps(attente, { mention: MENTION }) } }); // pas assignable
    if (r.statut !== 201) throw new Error(`création de l'alerte : ${r.statut}`);
  } else if (action === "relancer") {
    const c = await github(`/issues/${issue.number}/comments`, { methode: "POST", corps: { body: texteRelance(attente, MENTION) } });
    if (c.statut !== 201) throw new Error(`relance : ${c.statut}`);
    await github(`/issues/${issue.number}`, { methode: "PATCH", corps: { title: titre(attente), body: corps(attente, { mention: MENTION }) } });
  } else if (action === "mettre-a-jour") {
    await github(`/issues/${issue.number}`, { methode: "PATCH", corps: { title: titre(attente), body: corps(attente, { mention: MENTION }) } });
  } else if (action === "fermer") {
    const r = await github(`/issues/${issue.number}`, { methode: "PATCH", corps: { state: "closed", state_reason: "completed" } });
    if (r.statut !== 200) throw new Error(`fermeture : ${r.statut}`);
  }
}

main().catch((e) => {
  console.log(`::error::${e.message}`);
  process.exitCode = 1;
});
