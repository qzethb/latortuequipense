// Petits outils partagés par toute l'administration.

export const CONFIG = {
  proprietaire: "qzethb",
  depot: "latortuequipense",
  branche: "main",
  depotNotes: "latortuequipense-notes",
  site: "https://latortuequipense.fr",
  goatcounter: "https://latortue.goatcounter.com",
  // ID client OAuth pour Search Console (public). Peut aussi être saisi dans les réglages.
  googleClientId: "953778871981-f3c4pbr7osa01j5sljv43f1141vqgft4.apps.googleusercontent.com",
};

export const $ = (selecteur, racine = document) => racine.querySelector(selecteur);

// h("button", { class: "x", onclick }, "texte", autreNoeud)
export function h(balise, attributs = {}, ...enfants) {
  const element = document.createElement(balise);
  for (const [nom, valeur] of Object.entries(attributs || {})) {
    if (valeur === null || valeur === undefined || valeur === false) continue;
    if (nom.startsWith("on")) element.addEventListener(nom.slice(2), valeur);
    else if (nom === "class") element.className = valeur;
    else if (nom === "value" || nom === "checked") element[nom] = valeur;
    else element.setAttribute(nom, valeur === true ? "" : String(valeur));
  }
  element.append(...enfants.flat().filter((enfant) => enfant !== null && enfant !== undefined && enfant !== false));
  return element;
}

export const lireLocal = (cle) => {
  try { return localStorage.getItem(cle) || ""; } catch { return ""; }
};
export const ecrireLocal = (cle, valeur) => {
  try {
    if (valeur) localStorage.setItem(cle, valeur);
    else localStorage.removeItem(cle);
  } catch { /* stockage indisponible */ }
};

export function annoncer(message, type = "info") {
  const zone = $("#annonces");
  const bulle = h("div", { class: `annonce annonce--${type}` },
    h("span", {}, message),
    h("button", { type: "button", "aria-label": "Fermer", onclick: () => bulle.remove() }, "×"));
  zone.append(bulle);
  if (type !== "erreur") setTimeout(() => bulle.remove(), 8000);
}

// Fenêtre modale ; renvoie une fonction de fermeture.
export function modale(titre, ...contenu) {
  const dialogue = h("dialog", { class: "modale" });
  const fermer = () => { dialogue.close(); dialogue.remove(); };
  dialogue.append(
    h("header", {}, h("h2", {}, titre),
      h("button", { type: "button", class: "bouton bouton--nu", onclick: fermer }, "Fermer")),
    ...contenu.flat(),
  );
  dialogue.addEventListener("cancel", () => dialogue.remove());
  document.body.append(dialogue);
  dialogue.showModal();
  return fermer;
}

export const aujourdhui = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const dateFr = (iso, options = { day: "numeric", month: "long", year: "numeric" }) => {
  if (!iso) return "";
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("fr-FR", options);
};

export const slugifier = (texte) => texte.normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");

export const sansAccents = (texte) => texte.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export const liste = (texte) => [...new Set(texte.split(",").map((v) => v.trim()).filter(Boolean))];

export const tronquer = (texte, max) => (texte.length > max ? `${texte.slice(0, max - 1).trimEnd()}…` : texte);

export const nombre = (valeur) => Number(valeur || 0).toLocaleString("fr-FR");

export function tableau(colonnes, lignes, vide = "Aucune donnée.") {
  if (!lignes.length) return h("p", { class: "aide" }, vide);
  return h("div", { class: "defile" }, h("table", { class: "table" },
    h("thead", {}, h("tr", {}, colonnes.map((c) => h("th", {}, c)))),
    h("tbody", {}, lignes.map((ligne) => h("tr", {}, ligne.map((cellule) => h("td", {}, cellule)))))));
}

// Histogramme simple : points = [{ libelle, valeur }]
export function histogramme(points, unite) {
  const max = Math.max(1, ...points.map((p) => p.valeur));
  return h("div", { class: "histogramme", role: "img", "aria-label": `${unite} par jour` },
    points.map((point) => {
      const barre = h("span", { title: `${dateFr(point.libelle)} : ${nombre(point.valeur)} ${unite}` });
      barre.style.height = `${Math.max(2, (point.valeur / max) * 100)}%`;
      return barre;
    }));
}
