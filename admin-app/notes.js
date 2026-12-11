// Notes privées : dépôt PRIVÉ distinct, avec son propre jeton.
import { CONFIG, h, annoncer, lireLocal, ecrireLocal, sansAccents } from "./outils.js";
import { base64VersTexte, octetsVersBase64 } from "./github.js";

const CLE = "tortue-notes-jeton";
const DEPOT = `https://api.github.com/repos/${CONFIG.proprietaire}/${CONFIG.depotNotes}`;
let jetonSession = "";

export function ecranNotes(racine) {
  let jeton = jetonSession || lireLocal(CLE);
  let notes = [];
  let sha = null;
  let courante = null;
  let modifie = false;
  let occupe = false;

  async function api(url, options = {}) {
    const reponse = await fetch(url, {
      cache: "no-store", ...options,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${jeton}`, "X-GitHub-Api-Version": "2022-11-28" },
    });
    if (reponse.status === 404 && url.endsWith("notes.json") && !options.method) return null;
    if (!reponse.ok) {
      if (reponse.status === 409 || reponse.status === 422) throw new Error("Les notes ont changé ailleurs. Copiez votre texte puis rechargez la page.");
      if (reponse.status === 401) throw new Error("Jeton invalide ou expiré.");
      if (reponse.status === 404) throw new Error(`Dépôt ${CONFIG.depotNotes} introuvable, ou jeton sans accès.`);
      throw new Error(`GitHub a répondu ${reponse.status}.`);
    }
    return reponse.json();
  }
  // Garde-fou : jamais d'écriture dans un dépôt public.
  async function verifierPrive() {
    if (!(await api(DEPOT)).private) throw new Error("Le dépôt des notes est public : passez-le en privé.");
  }
  async function ecrire(prochaines) {
    const contenu = `${JSON.stringify({ version: 1, notes: prochaines }, null, 2)}\n`;
    const octets = new TextEncoder().encode(contenu);
    if (octets.length > 900 * 1024) throw new Error("Le fichier de notes dépasse 900 Ko.");
    await verifierPrive();
    const resultat = await api(`${DEPOT}/contents/notes.json`, {
      method: "PUT",
      body: JSON.stringify({ message: "Mise à jour des notes", content: octetsVersBase64(octets), ...(sha ? { sha } : {}) }),
    });
    sha = resultat.content.sha;
    notes = prochaines;
  }

  const recherche = h("input", { type: "search", placeholder: "Rechercher", "aria-label": "Rechercher dans les notes" });
  const liste = h("ul", { class: "notes-liste" });
  const titre = h("input", { type: "text", maxlength: 200 });
  const texte = h("textarea", { rows: 18 });
  const epingle = h("input", { type: "checkbox" });
  const formulaire = h("form", { class: "formulaire", hidden: true },
    h("label", { class: "champ" }, h("span", {}, "Titre"), titre),
    h("label", { class: "champ" }, h("span", {}, "Note"), texte),
    h("label", { class: "case" }, epingle, "Épingler en haut"),
    h("div", { class: "actions" },
      h("button", { type: "submit", class: "bouton bouton--fort" }, "Enregistrer"),
      h("button", { type: "button", class: "bouton bouton--danger", onclick: () => effacer() }, "Supprimer")));
  const nom = (n) => n.titre.trim() || n.texte.trim().split("\n")[0].slice(0, 60) || "Note sans titre";

  function dessiner() {
    const termes = sansAccents(recherche.value.trim());
    liste.replaceChildren(...notes
      .filter((n) => !termes || sansAccents(`${n.titre}\n${n.texte}`).includes(termes))
      .sort((a, b) => Number(b.epingle) - Number(a.epingle) || b.maj.localeCompare(a.maj))
      .map((n) => h("li", {}, h("button", { type: "button", "aria-current": n.id === courante?.id ? "true" : null, onclick: () => ouvrirNote(n) },
        h("strong", {}, `${n.epingle ? "★ " : ""}${nom(n)}`), h("small", {}, n.maj ? new Date(n.maj).toLocaleDateString("fr-FR") : "")))));
  }
  const abandonner = () => !modifie || window.confirm("Abandonner les modifications non enregistrées ?");
  function ouvrirNote(note) {
    if (!abandonner()) return;
    courante = note;
    formulaire.hidden = !note;
    if (note) { titre.value = note.titre; texte.value = note.texte; epingle.checked = note.epingle; }
    modifie = false;
    dessiner();
  }
  async function effacer() {
    if (!courante || occupe || !window.confirm(`Supprimer la note « ${nom(courante)} » ?`)) return;
    occupe = true;
    try {
      if (courante.maj) await ecrire(notes.filter((n) => n.id !== courante.id));
      modifie = false;
      ouvrirNote(null);
    } catch (erreur) { annoncer(erreur.message, "erreur"); } finally { occupe = false; }
  }
  formulaire.addEventListener("input", () => { modifie = true; });
  formulaire.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (occupe || (!titre.value.trim() && !texte.value.trim())) return;
    occupe = true;
    const maintenant = new Date().toISOString();
    const note = { ...courante, titre: titre.value.trim(), texte: texte.value, epingle: epingle.checked, cree: courante.cree || maintenant, maj: maintenant };
    try {
      await ecrire([...notes.filter((n) => n.id !== note.id), note]);
      courante = note;
      modifie = false;
      dessiner();
      annoncer("Note enregistrée.", "succes");
    } catch (erreur) { annoncer(erreur.message, "erreur"); } finally { occupe = false; }
  });
  recherche.addEventListener("input", dessiner);

  const champJeton = h("input", { type: "password", autocomplete: "off", "data-guillemets": "non" });
  const memoriser = h("input", { type: "checkbox" });
  const connexion = h("form", { class: "bloc formulaire" },
    h("p", {}, `Jeton à granularité fine limité au seul dépôt privé ${CONFIG.proprietaire}/${CONFIG.depotNotes} (« Contents : Read and write »).`),
    h("label", { class: "champ" }, h("span", {}, "Jeton des notes"), champJeton),
    h("label", { class: "case" }, memoriser, "Se souvenir sur cet appareil"),
    h("button", { type: "submit", class: "bouton bouton--fort" }, "Ouvrir mes notes"));
  const espace = h("div", { class: "notes" }, h("div", {}, recherche, liste), formulaire);
  const entete = h("div", { class: "barre-action" }, h("h1", {}, "Notes privées"));
  racine.replaceChildren(entete, connexion);

  async function ouvrir(memorise) {
    try {
      await verifierPrive();
      const fichier = await api(`${DEPOT}/contents/notes.json`);
      sha = fichier?.sha || null;
      notes = fichier ? (JSON.parse(base64VersTexte(fichier.content)).notes || []).map((n) => ({
        id: String(n.id), titre: String(n.titre || ""), texte: String(n.texte || ""),
        epingle: Boolean(n.epingle), cree: String(n.cree || ""), maj: String(n.maj || ""),
      })) : [];
      jetonSession = jeton;
      if (memorise) ecrireLocal(CLE, jeton);
      entete.append(
        h("button", { type: "button", class: "bouton bouton--fort", onclick: () => { ouvrirNote({ id: crypto.randomUUID(), titre: "", texte: "", epingle: false, cree: "", maj: "" }); titre.focus(); } }, "Nouvelle note"),
        h("button", { type: "button", class: "bouton bouton--nu", onclick: () => { ecrireLocal(CLE, ""); jetonSession = ""; modifie = false; ecranNotes(racine); } }, "Oublier le jeton"));
      connexion.replaceWith(espace);
      dessiner();
    } catch (erreur) { annoncer(erreur.message, "erreur"); }
  }
  connexion.addEventListener("submit", (e) => {
    e.preventDefault();
    jeton = champJeton.value.trim();
    if (jeton) ouvrir(memoriser.checked);
  });
  if (jeton) ouvrir(false);

  return { modifie: () => modifie, occupe: () => occupe };
}
