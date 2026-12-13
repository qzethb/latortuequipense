// Aperçu fidèle : un cadre isolé qui charge les vraies feuilles de style du site.
import { h } from "./outils.js";

const KATEX = "https://cdn.jsdelivr.net/npm/katex@0.16.47/dist/";
const FEUILLES = {
  article: ["charte.css", "article.css"],
  critique: ["charte.css", "critique.css", "article.css"],
  edito: ["charte.css", "critique.css", "accueil.css", "listes.css"],
};
const CLASSES = { article: "page-article", critique: "page-critique-detail", edito: "" };

export function creerApercu(type) {
  const cadre = h("iframe", { class: "apercu-cadre", title: "Aperçu de la page" });
  let pret = false;
  let attente = null;
  let defilement = 0;

  const polices = "https://fonts.googleapis.com/css2?family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Oswald:wght@400;500;600&family=Playfair+Display:ital,wght@0,500;0,700;0,800;1,700&display=swap";
  const liens = [polices, ...FEUILLES[type], `${KATEX}katex.min.css`]
    .map((url) => `<link rel="stylesheet" href="${url.replaceAll("&", "&amp;")}">`).join("");
  cadre.srcdoc = `<!doctype html><html lang="fr"><head><meta charset="utf-8">${liens}</head><body class="${CLASSES[type]}"><div class="page"></div></body></html>`;

  const dessiner = (noeud) => {
    const doc = cadre.contentDocument;
    doc.querySelector(".page").replaceChildren(doc.importNode(noeud, true));
    // Le thème choisi sur le site s'applique aussi à l'aperçu.
    const theme = localStorage.getItem("la-tortue-theme");
    if (theme) doc.documentElement.dataset.theme = theme;
    if (window.renderMathInElement) {
      window.renderMathInElement(doc.body, {
        throwOnError: false,
        delimiters: [{ left: "$$", right: "$$", display: true }, { left: "\\[", right: "\\]", display: true }, { left: "\\(", right: "\\)", display: false }],
      });
    }
    cadre.contentWindow.scrollTo(0, defilement);
  };

  cadre.addEventListener("load", () => {
    pret = true;
    // Les liens ne quittent pas l'aperçu ; les notes y défilent.
    cadre.contentDocument.addEventListener("click", (e) => {
      const lien = e.target.closest?.("a");
      if (!lien) return;
      e.preventDefault();
      const href = lien.getAttribute("href") || "";
      if (href.startsWith("#") && href.length > 1) cadre.contentDocument.getElementById(href.slice(1))?.scrollIntoView({ block: "center" });
    });
    if (attente) dessiner(attente);
  });

  return {
    cadre,
    afficher(noeud) {
      attente = noeud;
      if (!pret) return;
      defilement = cadre.contentWindow.scrollY;
      dessiner(noeud);
    },
    // Place l'aperçu à la même proportion que le curseur dans l'éditeur.
    suivre(proportion) {
      if (!pret) return;
      const racine = cadre.contentDocument.documentElement;
      cadre.contentWindow.scrollTo(0, proportion * (racine.scrollHeight - racine.clientHeight));
    },
  };
}
