// Prévenance « commentaires à modérer » : la décision, sans aucun accès réseau (voir prevenir-moderation.mjs).
//
// Principe : une alerte GitHub (issue) « Commentaires à modérer » existe tant que des commentaires attendent.
//  - rien en attente           → l'alerte est fermée ;
//  - premiers commentaires     → l'alerte est créée (GitHub envoie un e-mail) ;
//  - d'autres commentaires     → un commentaire est ajouté à l'alerte (nouvel e-mail) ;
//  - moins de commentaires     → l'alerte est seulement mise à jour, sans e-mail.
// Le nombre déjà signalé est gardé dans l'alerte elle-même (marque invisible), donc rien à stocker ailleurs.
// Aucun texte de lecteur n'est jamais recopié : uniquement des nombres.

export const TITRE = "Commentaires à modérer";
export const PAGE_MODERATION = "https://latortuequipense.fr/moderation.html";

const MARQUE = /<!--\s*attente:(\d{1,6})\s*-->/;

export const total = (attente) => attente.tortue + attente.expression;

export const titre = (attente) => `${TITRE} (${total(attente)})`;

export function lireNombreSignale(corps) {
  const m = MARQUE.exec(String(corps || ""));
  return m ? Number(m[1]) : 0;
}

const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;

export function corps(attente, { mention = "" } = {}) {
  const lignes = [`<!-- attente:${total(attente)} -->`];
  if (mention) lignes.push(`${mention}`, "");
  lignes.push(`**${pluriel(total(attente), "commentaire")} en attente de relecture.**`, "");
  lignes.push(`- La Tortue : ${attente.tortue}`, `- Expression : ${attente.expression}`, "");
  lignes.push(`Pour les relire : ${PAGE_MODERATION}`, "");
  lignes.push("_Message automatique. Il ne contient aucun texte de lecteur ; cette alerte se ferme toute seule quand il n'y a plus rien à relire._");
  return lignes.join("\n");
}

export const texteRelance = (attente, mention = "") =>
  `${mention ? `${mention} ` : ""}${pluriel(total(attente), "commentaire")} en attente (La Tortue : ${attente.tortue}, Expression : ${attente.expression}). ${PAGE_MODERATION}`;

// `issue` : l'alerte ouverte ({ number, body }) ou null.
export function decider({ attente, issue }) {
  const n = total(attente);
  if (n === 0) return issue ? { action: "fermer" } : { action: "rien" };
  if (!issue) return { action: "creer" };
  const signale = lireNombreSignale(issue.body);
  if (n > signale) return { action: "relancer" };   // plus de commentaires qu'à la dernière alerte
  if (n < signale) return { action: "mettre-a-jour" }; // il en reste moins : on met à jour, sans bruit
  return { action: "rien" };
}

// La réponse de l'API doit être exactement { attente: { tortue: n, expression: n } } avec des entiers raisonnables.
export function lireAttente(donnees) {
  const a = donnees && donnees.attente;
  const ok = (v) => Number.isInteger(v) && v >= 0 && v <= 100000;
  if (!a || !ok(a.tortue) || !ok(a.expression)) return null;
  return { tortue: a.tortue, expression: a.expression };
}
