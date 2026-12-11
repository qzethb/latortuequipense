// Numéros du journal Expression et pages d'information du site.
import { h, annoncer, aujourdhui, dateFr, tableau } from "./outils.js";
import { arborescence, lireFichier, commiter, jeton } from "./github.js";
import { connexionRequise } from "./gestion.js";
import { normaliserLien } from "./editeur.js";
import { lienSur, nettoyerNoeud } from "./nettoyage.js";

const titre = (texte, ...actions) => h("div", { class: "barre-action" }, h("h1", {}, texte), ...actions);
const LARGEUR = 1400; // même largeur de page que expression/ajouter-numero.py

/* ---------- Expression ---------- */
async function lirePdf() {
  // Bibliothèque PDF.js copiée dans le dépôt (aucun script tiers n'est chargé).
  await import("./vendor/pdf.worker.min.mjs");
  return import("./vendor/pdf.min.mjs");
}

export async function ecranExpression(racine) {
  let occupe = false;
  const zone = h("div", {}, h("p", { class: "aide" }, "Chargement…"));
  const choix = h("input", { type: "file", accept: "application/pdf" });
  const date = h("input", { type: "date", value: aujourdhui() });
  const nom = h("input", { type: "text", maxlength: 60, placeholder: "Automatique (Numéro 2, 3…)" });
  const etat = h("p", { class: "aide", role: "status" });
  const bouton = h("button", { type: "submit", class: "bouton bouton--fort" }, "Mettre en ligne");
  const formulaire = h("form", { class: "bloc formulaire" }, h("h2", {}, "Ajouter un numéro"),
    h("label", { class: "champ" }, h("span", {}, "Fichier PDF"), choix),
    h("label", { class: "champ" }, h("span", {}, "Date du numéro"), date, h("small", {}, "Une date déjà utilisée remplace le numéro correspondant.")),
    h("label", { class: "champ" }, h("span", {}, "Nom affiché (facultatif)"), nom),
    bouton, etat);
  racine.replaceChildren(titre("Expression", h("a", { class: "bouton", href: "expression/", target: "_blank", rel: "noopener" }, "Ouvrir la liseuse")), zone);
  if (!jeton()) { zone.replaceChildren(connexionRequise()); return {}; }

  let numeros = [];
  let sha = null;
  const ecrireListe = (liste) => ({ chemin: "expression/numeros.json", texte: `${JSON.stringify(liste, null, 2)}\n` });

  const retirer = async (numero) => {
    if (!window.confirm(`Retirer « ${numero.titre} » de la liseuse ? Ses pages seront supprimées.`)) return;
    try {
      const fichiers = await arborescence();
      const pages = [...fichiers.keys()].filter((c) => c.startsWith(`expression/numeros/${numero.id}/`));
      await commiter(`Expression : retrait de ${numero.id}`,
        [ecrireListe(numeros.filter((n) => n.id !== numero.id)), ...pages.map((chemin) => ({ chemin, supprimer: true }))],
        { "expression/numeros.json": sha });
      annoncer("Numéro retiré.", "succes");
      await charger();
    } catch (erreur) { annoncer(erreur.message, "erreur"); }
  };

  async function charger() {
    const fichier = await lireFichier("expression/numeros.json");
    numeros = fichier ? JSON.parse(fichier.texte) : [];
    sha = fichier?.sha || null;
    zone.replaceChildren(formulaire, h("section", { class: "bloc" }, h("h2", {}, "Numéros en ligne"),
      tableau(["Nom", "Date", "Pages", ""], numeros.map((n) => [n.titre, n.id, String(n.pages),
        h("button", { type: "button", class: "bouton bouton--danger", onclick: () => retirer(n) }, "Retirer")]), "Aucun numéro.")));
  }

  formulaire.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pdf = choix.files[0];
    if (occupe) return;
    if (!pdf || !date.value) { annoncer("Choisissez un PDF et une date.", "erreur"); return; }
    const ancien = numeros.find((n) => n.id === date.value);
    if (ancien && !window.confirm(`Remplacer « ${ancien.titre} » ?`)) return;
    occupe = true;
    bouton.disabled = true;
    try {
      etat.textContent = "Lecture du PDF…";
      const pdfjs = await lirePdf();
      const document_ = await pdfjs.getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), isEvalSupported: false }).promise;
      const dossier = `expression/numeros/${date.value}`;
      const changements = [];
      let ratio = 0;
      for (let i = 1; i <= document_.numPages; i += 1) {
        etat.textContent = `Préparation de la page ${i} sur ${document_.numPages}…`;
        const page = await document_.getPage(i);
        const base = page.getViewport({ scale: 1 });
        if (i === 1) ratio = Math.round((base.width / base.height) * 100000) / 100000;
        const vue = page.getViewport({ scale: LARGEUR / base.width });
        const toile = h("canvas", { width: Math.round(vue.width), height: Math.round(vue.height) });
        await page.render({ canvasContext: toile.getContext("2d"), viewport: vue }).promise;
        const image = await new Promise((r) => toile.toBlob(r, "image/webp", 0.8));
        if (image?.type !== "image/webp") throw new Error("Ce navigateur ne sait pas créer d’images WebP : utilisez Chrome, Edge ou Firefox.");
        changements.push({ chemin: `${dossier}/page-${String(i).padStart(2, "0")}.webp`, fichier: image });
      }
      const nomPdf = `expression-${date.value}.pdf`;
      changements.push({ chemin: `${dossier}/${nomPdf}`, fichier: pdf });
      // Pages en trop d'une ancienne version du même numéro
      const voulus = new Set(changements.map((c) => c.chemin));
      for (const chemin of (await arborescence()).keys()) {
        if (chemin.startsWith(`${dossier}/`) && !voulus.has(chemin)) changements.push({ chemin, supprimer: true });
      }
      const autres = numeros.filter((n) => n.id !== date.value);
      const liste = [...autres, {
        id: date.value, titre: nom.value.trim() || ancien?.titre || `Numéro ${autres.length + 1}`,
        pages: document_.numPages, ratio, pdf: nomPdf,
      }].sort((a, b) => b.id.localeCompare(a.id));
      changements.push(ecrireListe(liste));
      etat.textContent = "Envoi vers GitHub (cela peut prendre une minute)…";
      await commiter(`Expression : numéro ${date.value}`, changements, { "expression/numeros.json": sha });
      formulaire.reset();
      etat.textContent = "";
      annoncer("Numéro envoyé. Il apparaîtra dans la liseuse d’ici quelques minutes.", "succes");
      await charger();
    } catch (erreur) {
      etat.textContent = "";
      annoncer(erreur.message, "erreur");
    } finally {
      occupe = false;
      bouton.disabled = false;
    }
  });
  await charger();
  return { occupe: () => occupe };
}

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
