// Médiathèque, classement (tags, disciplines, catégories) et sauvegarde.
import { CONFIG, h, annoncer, aujourdhui, nombre, tableau } from "./outils.js";
import { arborescence, lireBlob, commiter, chargerContenus, jeton } from "./github.js";
import { connexionRequise } from "./gestion.js";
import { compresser } from "./images.js";

const titre = (texte, ...actions) => h("div", { class: "barre-action" }, h("h1", {}, texte), ...actions);

/* ---------- Médiathèque ---------- */
const EST_IMAGE = /^(images|images-critiques)\/[^/]+\.(png|jpe?g|gif|webp)$/i;
// Fichiers dans lesquels une image peut être citée.
const CITANTS = /^(?!admin)(?:[^/]+\.(?:html|css|js|xml|json)|(?:articles|critiques|expression)\/[^/]+\.html|(?:articles-data|articles-data-avenir|critiques-data|critiques-data-avenir|site-data)\/[^/]+\.json)$/;

export async function ecranMediatheque(racine) {
  const zone = h("div", {}, h("p", { class: "aide" }, "Analyse du site…"));
  const seulementInutilisees = h("input", { type: "checkbox" });
  racine.replaceChildren(titre("Médiathèque", h("label", { class: "case" }, seulementInutilisees, "Inutilisées seulement")), zone);
  if (!jeton()) { zone.replaceChildren(connexionRequise()); return; }

  let images = [];
  async function charger() {
    const fichiers = await arborescence();
    const textes = await Promise.all([...fichiers].filter(([c]) => CITANTS.test(c)).map(async ([chemin, sha]) => [chemin, await lireBlob(sha)]));
    images = [...fichiers].filter(([c]) => EST_IMAGE.test(c)).map(([chemin, sha]) => {
      const nom = chemin.split("/").pop();
      return { chemin, sha, usages: textes.filter(([, t]) => t.includes(`/${nom}`) || t.includes(`"${nom}"`)).map(([c]) => c) };
    });
    dessiner();
  }

  const supprimer = async (image) => {
    if (!window.confirm(`Supprimer ${image.chemin} ? Aucune page ne semble l’utiliser.`)) return;
    try {
      await commiter(`Médiathèque : suppression de ${image.chemin}`, [{ chemin: image.chemin, supprimer: true }], { [image.chemin]: image.sha });
      annoncer("Image supprimée.", "succes");
      await charger();
    } catch (erreur) { annoncer(erreur.message, "erreur"); }
  };
  const remplacer = (image) => {
    const extension = image.chemin.split(".").pop().toLowerCase().replace("jpeg", "jpg");
    const type = `image/${extension === "jpg" ? "jpeg" : extension}`;
    const saisie = h("input", { type: "file", accept: type });
    saisie.addEventListener("change", async () => {
      const fichier = saisie.files[0];
      if (!fichier) return;
      if (fichier.type !== type) { annoncer(`Choisissez un fichier ${extension.toUpperCase()}, comme l’image remplacée.`, "erreur"); return; }
      if (!window.confirm(`Remplacer ${image.chemin} partout où elle apparaît ?`)) return;
      try {
        await commiter(`Médiathèque : remplacement de ${image.chemin}`, [{ chemin: image.chemin, fichier: await compresser(fichier) }], { [image.chemin]: image.sha });
        annoncer("Image remplacée. Le navigateur peut afficher l’ancienne pendant quelques minutes.", "succes");
        await charger();
      } catch (erreur) { annoncer(erreur.message, "erreur"); }
    });
    saisie.click();
  };

  function dessiner() {
    const visibles = images.filter((i) => !seulementInutilisees.checked || !i.usages.length);
    const inutiles = images.filter((i) => !i.usages.length).length;
    zone.replaceChildren(
      h("p", { class: "aide" }, `${nombre(images.length)} images, dont ${nombre(inutiles)} sans utilisation trouvée.`),
      h("div", { class: "galerie" }, visibles.map((image) => h("figure", {},
        h("a", { href: image.chemin, target: "_blank", rel: "noopener" }, h("img", { src: image.chemin, alt: "", loading: "lazy" })),
        h("figcaption", {},
          h("strong", {}, image.chemin),
          h("small", { title: image.usages.join("\n") }, image.usages.length ? `Utilisée dans ${image.usages.length} fichier(s)` : "Inutilisée"),
          h("div", { class: "actions" },
            h("button", { type: "button", class: "bouton", onclick: () => remplacer(image) }, "Remplacer"),
            !image.usages.length && h("button", { type: "button", class: "bouton bouton--danger", onclick: () => supprimer(image) }, "Supprimer")))))));
  }
  seulementInutilisees.addEventListener("change", dessiner);
  await charger();
}

/* ---------- Classement ---------- */
const CHAMPS = [["tags", "Tags"], ["disciplines", "Disciplines"], ["categories", "Catégories"]];

export async function ecranClassement(racine) {
  const zone = h("div", {}, h("p", { class: "aide" }, "Chargement…"));
  racine.replaceChildren(titre("Tags et catégories"), h("p", { class: "aide" }, "Renommer une valeur avec le nom d’une autre les fusionne, dans tous les contenus."), zone);
  if (!jeton()) { zone.replaceChildren(connexionRequise()); return; }
  let contenus = [];

  // nouvelle = null pour retirer la valeur
  async function appliquer(champ, ancienne, nouvelle) {
    const concernes = contenus.filter((c) => (c.donnees[champ] || []).includes(ancienne));
    const question = nouvelle === null ? `Retirer « ${ancienne} » de ${concernes.length} contenu(s) ?` : `Remplacer « ${ancienne} » par « ${nouvelle} » dans ${concernes.length} contenu(s) ?`;
    if (!window.confirm(question)) return;
    const attendus = {};
    const changements = concernes.map((c) => {
      const valeurs = [...new Set(c.donnees[champ].map((v) => (v === ancienne ? nouvelle : v)).filter(Boolean))];
      attendus[c.chemin] = c.sha;
      return { chemin: c.chemin, texte: `${JSON.stringify({ ...c.donnees, [champ]: valeurs }, null, 2)}\n` };
    });
    try {
      await commiter(`Classement : ${champ} « ${ancienne} »`, changements, attendus);
      annoncer("Classement mis à jour.", "succes");
      await charger();
    } catch (erreur) { annoncer(erreur.message, "erreur"); }
  }

  async function charger() {
    contenus = await chargerContenus();
    zone.replaceChildren(h("div", { class: "grille" }, CHAMPS.map(([champ, libelle]) => {
      const comptes = new Map();
      for (const c of contenus) for (const v of c.donnees[champ] || []) comptes.set(v, (comptes.get(v) || 0) + 1);
      const lignes = [...comptes].sort((a, b) => a[0].localeCompare(b[0], "fr")).map(([valeur, total]) => [
        valeur, String(total),
        h("div", { class: "actions" },
          h("button", {
            type: "button", class: "bouton",
            onclick: () => {
              const nouvelle = (window.prompt(`Nouveau nom pour « ${valeur} » :`, valeur) || "").trim();
              if (nouvelle && nouvelle !== valeur) appliquer(champ, valeur, nouvelle);
            },
          }, "Renommer"),
          h("button", { type: "button", class: "bouton bouton--danger", onclick: () => appliquer(champ, valeur, null) }, "Retirer")),
      ]);
      return h("section", { class: "bloc" }, h("h2", {}, libelle), tableau(["Valeur", "Usages", ""], lignes, "Aucune valeur."));
    })));
  }
  await charger();
}

/* ---------- Sauvegarde ---------- */
export function ecranSauvegarde(racine) {
  const bouton = h("button", {
    type: "button", class: "bouton bouton--fort",
    onclick: async () => {
      bouton.disabled = true;
      try {
        const fichiers = await arborescence();
        const voulus = [...fichiers].filter(([c]) => /^(articles-data|articles-data-avenir|critiques-data|critiques-data-avenir|site-data)\/[^/]+\.json$|^expression\/numeros\.json$/.test(c));
        const contenu = {};
        for (const [chemin, sha] of voulus) contenu[chemin] = JSON.parse(await lireBlob(sha));
        const url = URL.createObjectURL(new Blob([JSON.stringify({ date: new Date().toISOString(), fichiers: contenu }, null, 2)], { type: "application/json" }));
        h("a", { href: url, download: `la-tortue-contenus-${aujourdhui()}.json` }).click();
        URL.revokeObjectURL(url);
      } catch (erreur) { annoncer(erreur.message, "erreur"); } finally { bouton.disabled = false; }
    },
  }, "Télécharger les textes");
  racine.replaceChildren(titre("Sauvegarde"),
    h("section", { class: "bloc" }, h("h2", {}, "Textes et classement"),
      h("p", {}, "Tous les articles, critiques et l’édito, publiés et à venir, dans un seul fichier (sans les images)."),
      jeton() ? bouton : connexionRequise()),
    h("section", { class: "bloc" }, h("h2", {}, "Site complet"),
      h("p", {}, "Toutes les pages, images et numéros d’Expression, dans une archive fournie par GitHub. Les notes privées n’en font pas partie."),
      h("a", { class: "bouton", href: `https://github.com/${CONFIG.proprietaire}/${CONFIG.depot}/archive/refs/heads/${CONFIG.branche}.zip` }, "Télécharger l’archive (.zip)")));
}
