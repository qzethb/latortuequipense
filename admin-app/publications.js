// Pages d'information du site.
import { h, annoncer, aujourdhui, dateFr } from "./outils.js";
import { lireFichier, commiter, jeton } from "./github.js";
import { connexionRequise } from "./gestion.js";
import { normaliserLien } from "./editeur.js";
import { lienSur, nettoyerNoeud } from "./nettoyage.js";

const titre = (texte, ...actions) => h("div", { class: "barre-action" }, h("h1", {}, texte), ...actions);
/* ---------- Pages d'information : édition visuelle, directement sur la page ---------- */
const PAGES = [
  ["a-propos.html", "À propos"], ["mentions-legales.html", "Mentions légales"], ["confidentialite.html", "Confidentialité"],
  ["accessibilite.html", "Accessibilité"], ["charte-utilisation-IA.html", "Charte d’utilisation de l’IA"],
];
// Seules ces zones sont modifiables : le reste (formulaire, mise en page) est protégé.
const ZONES = ".billet-texte, .lecture-texte, .billet-entete h1, .billet-entete h2, ul.contacts";

// Sépare la page autour de l'intérieur de <main>.
function decouper(source) {
  const ouverture = /<main\b[^>]*>/.exec(source);
  const fin = source.lastIndexOf("</main>");
  if (!ouverture || fin < 0) throw new Error("Cette page n’a pas de zone <main>.");
  const debut = ouverture.index + ouverture[0].length;
  return { avant: source.slice(0, debut), contenu: source.slice(debut, fin), apres: source.slice(fin) };
}

// Retire ce que le navigateur ajoute pendant l'édition.
function contenuPropre(principal) {
  const copie = principal.cloneNode(true);
  copie.querySelectorAll("[contenteditable]").forEach((e) => e.removeAttribute("contenteditable"));
  copie.querySelectorAll("[style]").forEach((e) => e.removeAttribute("style"));
  const renommer = (element, balise) => {
    const nouveau = element.ownerDocument.createElement(balise);
    nouveau.append(...element.childNodes);
    element.replaceWith(nouveau);
  };
  copie.querySelectorAll("span:not([class]):not([id])").forEach((e) => { if (!e.closest("ul.contacts, form")) e.replaceWith(...e.childNodes); });
  copie.querySelectorAll("b").forEach((e) => renommer(e, "strong"));
  copie.querySelectorAll("i").forEach((e) => renommer(e, "em"));
  copie.querySelectorAll(".billet-texte div:not([class]), .lecture-texte div:not([class])").forEach((e) => renommer(e, "p"));
  return copie.innerHTML;
}

export function ecranPages(racine) {
  let courante = null; // { chemin, sha, morceaux, crlf, initial }
  let occupe = false;
  let selection = null;
  const choix = h("select", { "aria-label": "Page à modifier" }, PAGES.map(([v, l]) => h("option", { value: v }, l)));
  const cadre = h("iframe", { class: "apercu-cadre page-editable", title: "Page à modifier" });
  const dater = h("input", { type: "checkbox", checked: true });
  const caseDate = h("label", { class: "case" }, dater, "Actualiser « Dernière mise à jour »");
  const publier = h("button", { type: "button", class: "bouton bouton--fort" }, "Enregistrer");

  const doc = () => cadre.contentDocument;
  const principal = () => doc()?.querySelector("main");
  const modifie = () => Boolean(courante?.initial) && Boolean(principal()) && contenuPropre(principal()) !== courante.initial;

  const reprendre = () => {
    if (!selection) { annoncer("Cliquez d’abord dans le texte.", "erreur"); return false; }
    cadre.contentWindow.focus();
    const courant = doc().getSelection();
    courant.removeAllRanges();
    courant.addRange(selection);
    return true;
  };
  const commande = (nom, valeur) => { if (reprendre()) doc().execCommand(nom, false, valeur); };
  const lienCourant = () => {
    const noeud = selection?.startContainer;
    return (noeud?.nodeType === 1 ? noeud : noeud?.parentElement)?.closest("a");
  };
  const lien = () => {
    if (!reprendre()) return;
    const existant = lienCourant();
    if (!existant && doc().getSelection().isCollapsed) { annoncer("Sélectionnez le texte à transformer en lien.", "erreur"); return; }
    const saisie = window.prompt("Adresse du lien (https://…, adresse e-mail ou page.html)", existant?.getAttribute("href") || "");
    const adresse = normaliserLien(saisie || "");
    if (!adresse) return;
    if (!lienSur(adresse)) { annoncer("Cette adresse n’est pas valide.", "erreur"); return; }
    if (existant) { existant.setAttribute("href", adresse); return; }
    doc().execCommand("createLink", false, adresse);
    principal().querySelectorAll(`a[href="${CSS.escape(adresse)}"]`).forEach((a) => a.classList.add("lien"));
  };
  const outils = [
    ["G", "Gras", () => commande("bold")], ["I", "Italique", () => commande("italic")],
    ["Paragraphe", "Paragraphe normal", () => commande("formatBlock", "p")], ["Intertitre", "Intertitre", () => commande("formatBlock", "h2")],
    ["Liste", "Liste à puces", () => commande("insertUnorderedList")], ["Lien", "Créer ou modifier un lien", lien],
    ["Délier", "Retirer le lien", () => commande("unlink")], ["↶", "Annuler", () => commande("undo")], ["↷", "Rétablir", () => commande("redo")],
  ];
  const barre = h("div", { class: "barre-outils", role: "toolbar", "aria-label": "Mise en forme" },
    outils.map(([libelle, nom, action]) => h("button", { type: "button", title: nom, "aria-label": nom, onmousedown: (e) => e.preventDefault(), onclick: action }, libelle)));

  const zone = h("div", {}, barre, cadre);
  racine.replaceChildren(titre("Pages d’information", choix, caseDate, publier),
    h("p", { class: "aide" }, "Cliquez dans un texte de la page pour le modifier. Les formulaires et la mise en page sont protégés."), zone);
  if (!jeton()) { zone.replaceWith(connexionRequise()); return {}; }

  function preparer() {
    const d = doc();
    if (!courante || !principal()) return;
    principal().querySelectorAll(ZONES).forEach((e) => { e.contentEditable = "true"; });
    const aide = d.createElement("link");
    aide.rel = "stylesheet";
    aide.href = "admin-app/edition-page.css";
    d.head.append(aide);
    // La sécurité de l'administration bloque <style> : les styles propres à la page sont appliqués autrement.
    const feuille = new cadre.contentWindow.CSSStyleSheet();
    feuille.replaceSync(courante.styles);
    d.adoptedStyleSheets = [feuille];
    d.addEventListener("click", (e) => { if (e.target.closest("a, button")) e.preventDefault(); });
    d.addEventListener("submit", (e) => e.preventDefault());
    d.addEventListener("selectionchange", () => {
      const s = d.getSelection();
      const dans = s.rangeCount && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest("[contenteditable='true']");
      if (dans) selection = s.getRangeAt(0).cloneRange();
    });
    // Le texte collé perd sa mise en forme d'origine.
    d.addEventListener("paste", (e) => {
      e.preventDefault();
      const html = e.clipboardData.getData("text/html");
      if (!html) { d.execCommand("insertText", false, e.clipboardData.getData("text/plain")); return; }
      const propre = document.createElement("div");
      new DOMParser().parseFromString(html, "text/html").body.childNodes.forEach((n) => nettoyerNoeud(n, propre, "critique"));
      d.execCommand("insertHTML", false, propre.innerHTML);
    });
    courante.initial = contenuPropre(principal());
    caseDate.hidden = !principal().querySelector(".billet-meta");
  }
  cadre.addEventListener("load", preparer);

  async function charger() {
    const chemin = choix.value;
    const fichier = await lireFichier(chemin);
    if (!fichier) { annoncer("Page introuvable.", "erreur"); return; }
    const source = fichier.texte.replace(/\r\n/g, "\n");
    courante = { chemin, sha: fichier.sha, morceaux: decouper(source), crlf: fichier.texte.includes("\r\n"), initial: "" };
    selection = null;
    courante.styles = Array.from(source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi), (m) => m[1]).join("\n");
    cadre.srcdoc = source.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "");
  }
  const essayer = () => charger().catch((erreur) => annoncer(erreur.message, "erreur"));
  choix.addEventListener("change", () => {
    if (modifie() && !window.confirm("Abandonner les modifications de cette page ?")) { choix.value = courante.chemin; return; }
    essayer();
  });
  publier.addEventListener("click", async () => {
    if (occupe) return;
    if (!modifie()) { annoncer("Aucune modification à enregistrer."); return; }
    occupe = true;
    publier.disabled = true;
    try {
      const date = principal().querySelector(".billet-meta");
      if (dater.checked && date?.textContent.includes("Dernière mise à jour")) {
        date.textContent = `Dernière mise à jour : ${dateFr(aujourdhui())}`;
      }
      const contenu = contenuPropre(principal());
      let page = courante.morceaux.avant + contenu + courante.morceaux.apres;
      if (courante.crlf) page = page.replace(/\n/g, "\r\n");
      const { fichiers } = await commiter(`Page : ${courante.chemin}`, [{ chemin: courante.chemin, texte: page }], { [courante.chemin]: courante.sha });
      courante.sha = fichiers.get(courante.chemin);
      courante.initial = contenu;
      annoncer("Page enregistrée. Elle sera à jour dans une à deux minutes.", "succes");
    } catch (erreur) { annoncer(erreur.message, "erreur"); } finally { occupe = false; publier.disabled = false; }
  });
  essayer();
  return { modifie, occupe: () => occupe };
}
