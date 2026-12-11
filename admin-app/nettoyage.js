// Nettoyage du HTML saisi ou collé, et gestion des notes de bas de page.

// Profils : ce que le générateur du site accepte pour chaque type de texte.
const PROFILS = {
  article: ["a", "blockquote", "br", "caption", "div", "em", "figcaption", "figure", "h2", "h3", "h4", "hr", "img",
    "li", "ol", "p", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul"],
  critique: ["a", "blockquote", "br", "em", "h2", "h3", "li", "ol", "p", "strong", "sub", "sup", "ul"],
};
PROFILS.edito = PROFILS.article;

const RENOMMEES = { b: "strong", i: "em", h1: "h2", h5: "h4", h6: "h4" };
const JETEES = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript",
  "head", "meta", "link", "title", "form", "input", "button", "select", "textarea"]);
const CLASSES = new Set(["footnote-back", "footnote-ref", "formule", "large", "lien", "numerotee", "tableau-defile", "texte", "total"]);
const BLOCS = new Set(["blockquote", "div", "figure", "h2", "h3", "h4", "hr", "ol", "p", "table", "ul"]);
const SELECTEUR_BLOCS = "p,div,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,figure,hr";

// Les liens relatifs vers une autre page du site (« autre-article.html ») sont acceptés.
export const lienSur = (href) => /^(?:https?:\/\/[^\s]+|mailto:[^\s]+|#[^\s]*|\/(?!\/)[^\s]*|\.\.?\/[^\s]*|[\w][\w./-]*\.(?:html|pdf)(?:[#?][^\s]*)?)$/i.test(href.trim());
const imageSure = (src) => /^(?:https?:\/\/[^\s]+|\/(?!\/)[^\s]*|(?:\.\.?\/)?images\/[^\s]+)$/i.test(src.trim());

export const numeroNote = (valeur, prefixe) => {
  const resultat = new RegExp(`^${prefixe}([1-9]\\d*)$`).exec(valeur || "");
  return resultat ? Number(resultat[1]) : null;
};

export function appelNote(numero) {
  const appel = document.createElement("a");
  appel.href = `#fn${numero}`;
  appel.className = "footnote-ref";
  appel.id = `fnref${numero}`;
  appel.setAttribute("role", "doc-noteref");
  appel.append(Object.assign(document.createElement("sup"), { textContent: String(numero) }));
  return appel;
}

export function nettoyerNoeud(noeud, destination, profil) {
  if (noeud.nodeType === Node.TEXT_NODE) {
    destination.append(document.createTextNode(noeud.nodeValue || ""));
    return;
  }
  if (noeud.nodeType !== Node.ELEMENT_NODE) return;
  const balise = noeud.localName.toLowerCase();
  if (JETEES.has(balise)) return;
  const deballer = () => noeud.childNodes.forEach((enfant) => nettoyerNoeud(enfant, destination, profil));
  const classes = (noeud.getAttribute("class") || "").split(/\s+/).filter((c) => CLASSES.has(c)).join(" ");
  let sortie = RENOMMEES[balise] || balise;
  if (sortie === "div" && !classes) {
    // <div> sans classe : un paragraphe, ou rien s'il contient déjà des blocs.
    if (noeud.querySelector(SELECTEUR_BLOCS)) { deballer(); return; }
    sortie = "p";
  }
  if (!PROFILS[profil].includes(sortie)) { deballer(); return; }

  const propre = document.createElement(sortie);
  if (sortie === "a") {
    const href = (noeud.getAttribute("href") || "").trim();
    if (!lienSur(href)) { deballer(); return; }
    propre.setAttribute("href", href);
    if (/^https?:/i.test(href)) propre.setAttribute("rel", "noopener noreferrer");
    if (classes === "lien") propre.className = "lien";
    if (classes.includes("footnote-ref") && numeroNote(noeud.id, "fnref")) {
      propre.id = noeud.id;
      propre.className = "footnote-ref";
      propre.setAttribute("role", "doc-noteref");
    }
  } else if (sortie === "img") {
    const envoi = noeud.getAttribute("data-envoi") || "";
    if (envoi) propre.setAttribute("data-envoi", envoi);
    else {
      const src = noeud.getAttribute("src") || "";
      if (!imageSure(src)) return;
      propre.setAttribute("src", src.trim());
      for (const nom of ["width", "height"]) {
        if (/^\d+$/.test(noeud.getAttribute(nom) || "")) propre.setAttribute(nom, noeud.getAttribute(nom));
      }
    }
    propre.setAttribute("alt", noeud.getAttribute("alt") || "");
    propre.setAttribute("loading", "lazy");
  } else {
    if (sortie === "li" && numeroNote(noeud.id, "fn")) propre.id = noeud.id;
    if (sortie === "h2" && /^(?:annexe|sources)(?:-\d+)?$/.test(noeud.id)) propre.id = noeud.id;
    if (sortie === "th" && /^(?:col|row)$/.test(noeud.getAttribute("scope") || "")) propre.setAttribute("scope", noeud.getAttribute("scope"));
    if (classes && profil !== "critique") propre.className = classes;
  }
  if (!["img", "br", "hr"].includes(sortie)) noeud.childNodes.forEach((enfant) => nettoyerNoeud(enfant, propre, profil));
  destination.append(propre);
}

// Renvoie un <div> contenant la version propre, regroupée en blocs.
export function nettoyer(html, profil) {
  const analyse = new DOMParser().parseFromString(html, "text/html");
  const brut = document.createElement("div");
  analyse.body.childNodes.forEach((n) => nettoyerNoeud(n, brut, profil));
  brut.querySelectorAll("p").forEach((p) => { if (!p.textContent.trim() && !p.querySelector("img")) p.remove(); });
  brut.querySelectorAll("figure").forEach((f) => { if (!f.querySelector("img")) f.remove(); });

  const resultat = document.createElement("div");
  let paragraphe = null;
  for (const noeud of Array.from(brut.childNodes)) {
    if (noeud.nodeType === Node.TEXT_NODE && !noeud.textContent.trim()) continue;
    if (noeud.nodeType === Node.ELEMENT_NODE && BLOCS.has(noeud.localName)) {
      paragraphe = null;
      resultat.append(noeud);
      continue;
    }
    if (!paragraphe) resultat.append(paragraphe = document.createElement("p"));
    paragraphe.append(noeud);
  }
  return resultat;
}

export const serialiser = (racine) => Array.from(racine.children).map((e) => e.outerHTML).join("\n");

/* Numérote les notes dans l'ordre des appels et recrée les liens de retour. */
export function renumeroterNotes(corps, notes, enDirect = false) {
  const resultat = { sansNote: 0, doublons: 0, orphelines: 0 };
  const liste = notes.querySelector("ol");
  const parNumero = new Map();
  const orphelines = [];
  for (const item of liste ? Array.from(liste.children) : []) {
    const numero = numeroNote(item.id, "fn");
    if (numero && !parNumero.has(numero)) parNumero.set(numero, item);
    else if (item.textContent.replace("↩", "").trim()) orphelines.push(item);
    else item.remove();
  }
  const pris = new Map();
  const ordre = [];
  corps.querySelectorAll("a.footnote-ref").forEach((appel) => {
    const ancien = numeroNote((appel.getAttribute("href") || "").slice(1), "fn");
    if (!ancien || !parNumero.has(ancien)) { resultat.sansNote += 1; return; }
    if (pris.has(ancien)) { resultat.doublons += 1; return; }
    pris.set(ancien, pris.size + 1);
    ordre.push({ appel, item: parNumero.get(ancien), numero: pris.size });
  });
  for (const { appel, item, numero } of ordre) {
    appel.setAttribute("href", `#fn${numero}`);
    appel.id = `fnref${numero}`;
    (appel.querySelector("sup") || appel.appendChild(document.createElement("sup"))).textContent = String(numero);
    item.id = `fn${numero}`;
    item.querySelectorAll("a.footnote-back, a[href^='#fnref']").forEach((a) => a.remove());
    const retour = Object.assign(document.createElement("a"), { textContent: "↩", className: "footnote-back" });
    retour.setAttribute("href", `#fnref${numero}`);
    retour.setAttribute("role", "doc-backlink");
    retour.setAttribute("aria-label", "Revenir à l’appel de note");
    if (enDirect) { appel.contentEditable = "false"; retour.contentEditable = "false"; }
    item.append(retour);
  }
  for (const [ancien, item] of parNumero) {
    if (pris.has(ancien)) continue;
    item.removeAttribute("id");
    item.querySelectorAll("a.footnote-back").forEach((a) => a.remove());
    orphelines.push(item);
  }
  resultat.orphelines = orphelines.length;
  if (liste) liste.append(...ordre.map((o) => o.item), ...orphelines);
  return resultat;
}

// Le nettoyage perd la classe des liens de retour : on la rétablit avant de renuméroter.
export const nettoyerNotes = (html) => nettoyer(html, "article");

/* ---------- Notes de bas de page d'un texte collé depuis Word ---------- */
const idWord = (valeur) => valeur.replace(/^#/, "").replace(/^_+/, "").replace(/^(?:ftn|edn)/i, "").toLowerCase();

export function extraireNotesWord(document_) {
  const blocs = Array.from(document_.body.querySelectorAll("[id]")).filter((n) =>
    /mso-element:\s*(?:footnote|endnote)\b(?!-list)/i.test(n.getAttribute("style") || "")
    || /^_?(?:ftn|edn|endnote)\d+$/i.test(n.id));
  if (!blocs.length) return null;
  const notes = new Map(blocs.map((b) => [idWord(b.id), b]));
  const appels = new Map(); // identifiant Word -> élément provisoire
  for (const lien of Array.from(document_.body.querySelectorAll("a"))) {
    if (blocs.some((b) => b.contains(lien))) continue;
    const style = (lien.getAttribute("style") || "").match(/mso-footnote-id\s*:\s*([^;\s]+)/i)?.[1];
    const href = lien.getAttribute("href") || "";
    const cle = idWord(style || (href.startsWith("#") ? href : ""));
    if (!notes.has(cle) || appels.has(cle)) continue;
    const marque = document_.createElement("span");
    marque.textContent = `\u0001${appels.size}\u0001`;
    lien.replaceWith(marque);
    appels.set(cle, notes.get(cle));
  }
  if (!appels.size) return null;
  document_.body.querySelectorAll("[style]").forEach((n) => {
    if (/mso-element:\s*(?:footnote|endnote)-list/i.test(n.getAttribute("style") || "")) n.remove();
  });
  blocs.forEach((b) => b.remove());
  return Array.from(appels.values()).map((bloc) => {
    const item = document.createElement("li");
    const copie = bloc.cloneNode(true);
    copie.querySelectorAll("a").forEach((a) => {
      if (/mso-footnote-id/i.test(a.getAttribute("style") || "") || /^#_?(?:ftn|edn)ref/i.test(a.getAttribute("href") || "")) a.remove();
    });
    const paragraphes = copie.querySelectorAll("p");
    (paragraphes.length ? Array.from(paragraphes) : [copie]).forEach((p, i) => {
      if (i) item.append(document.createElement("br"));
      p.childNodes.forEach((n) => nettoyerNoeud(n, item, "article"));
    });
    if (item.firstChild?.nodeType === Node.TEXT_NODE) item.firstChild.textContent = item.firstChild.textContent.replace(/^\s+/, "");
    return item;
  });
}
