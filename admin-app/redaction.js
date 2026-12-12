// Écran de rédaction commun aux articles, aux critiques et à l'édito.
import { CONFIG, h, annoncer, modale, aujourdhui, dateFr, slugifier, liste, tronquer, nombre } from "./outils.js";
import { DOSSIERS, arborescence, lireFichier, commiter, historique, jeton } from "./github.js";
import { enregistrerBrouillon, lireBrouillon, supprimerBrouillon } from "./brouillons.js";
import { creerEditeur, EXTENSIONS, A_COMPLETER } from "./editeur.js";
import { creerApercu } from "./apercu.js";
import { serialiser, lienSur } from "./nettoyage.js";
import { compresser } from "./images.js";

const CATEGORIES = {
  Livre: ["Roman", "Recueil de nouvelles", "Nouvelle", "Essai", "Poésie", "Théâtre", "Bande dessinée", "Biographie", "Autobiographie", "Témoignage", "Science-fiction", "Hard SF", "Space opera", "Planet opera", "Cyberpunk", "Uchronie", "Dystopie", "Post-apocalyptique", "Fantasy", "Fantasy épique", "Fantasy urbaine", "Dark fantasy", "Fantasy mythologique", "Romantasy", "Littérature blanche", "Polar", "Thriller", "Roman historique", "Horreur", "Aventure", "Romance"],
  Film: ["Drame", "Comédie", "Action", "Aventure", "Animation", "Documentaire", "Horreur", "Policier", "Thriller", "Romance", "Science-fiction", "Hard SF", "Space opera", "Planet opera", "Cyberpunk", "Uchronie", "Dystopie", "Post-apocalyptique", "Fantasy", "Fantasy épique", "Fantasy urbaine", "Dark fantasy", "Fantasy mythologique", "Romantasy", "Fantastique"],
};
CATEGORIES["Série"] = CATEGORIES.Film;
const DISCIPLINES = ["Anthropologie", "Géographie", "Histoire", "Psychologie", "Science politique", "Sociologie", "Biologie", "Écologie", "Mathématiques", "Médecine", "Physique", "Sciences", "Cinéma", "Littérature", "Philosophie", "Arts", "Musique", "Droit", "Économie", "Éducation", "Médias", "Religion"];
const THEMES = ["Amour", "Deuil", "Écriture", "Famille", "Guerre", "Identité", "Mémoire", "Mort", "Politique", "Révolution"];
const MOTS_PAR_MINUTE = 220;

const NOMS = {
  article: { un: "l’article", nouveau: "Nouvel article", dossier: "articles" },
  critique: { un: "la critique", nouveau: "Nouvelle critique", dossier: "critiques" },
  vulgarisation: { un: "la vulgarisation", nouveau: "Nouvelle vulgarisation", dossier: "vulgarisations" },
  edito: { un: "l’édito", nouveau: "Édito de l’accueil" },
};

/* ---------- Champs ---------- */
function champ(libelle, controle, aide) {
  return h("label", { class: "champ" }, h("span", {}, libelle), controle, aide && h("small", {}, aide));
}
const texte = (attributs = {}) => h("input", { type: "text", ...attributs });

// Cases à cocher + valeurs libres.
function choix(libelle, options) {
  const cases = h("div", { class: "cases" });
  const libres = texte({ placeholder: "Autres, séparées par des virgules", "aria-label": `${libelle} : autres valeurs` });
  let valeurs = options;
  const lireValeurs = () => [...new Set([...Array.from(cases.querySelectorAll("input:checked"), (c) => c.value), ...liste(libres.value)])];
  const ecrire = (selection = []) => {
    cases.replaceChildren(...valeurs.map((v) => h("label", {}, h("input", { type: "checkbox", value: v, checked: selection.includes(v) }), v)));
    libres.value = selection.filter((v) => !valeurs.includes(v)).join(", ");
  };
  ecrire();
  return {
    element: h("fieldset", { class: "champ" }, h("legend", {}, libelle), cases, libres),
    lire: lireValeurs,
    ecrire,
    proposer(nouvelles) { const selection = lireValeurs(); valeurs = nouvelles; ecrire(selection); },
  };
}

/* ---------- Écran ----------
 * mode : { nouveau: true } | { slug } | { copie: slug } | { brouillon: cle } */
export async function ecranRedaction(racine, type, mode) {
  const modele = type === "vulgarisation" ? "article" : type; // une vulgarisation se rédige comme un article
  const f = {};
  let origine = null; // { chemin, sha, etat, donnees } si le contenu existe sur GitHub
  let cle = `${type}:${type === "edito" ? "edito" : mode.slug || `nouveau-${Date.now()}`}`;
  let slugModifie = false;
  let couverture = null; // File choisi pour la critique
  let modifie = false;
  let occupe = false;
  let minuterie = 0;
  let attenteApercu = 0;
  let pret = false;

  const editeur = creerEditeur({ profil: modele, etiquette: `Texte de ${NOMS[type].un}`, surChangement: () => change() });
  const apercu = creerApercu(modele);
  const etat = h("p", { class: "etat-travail", role: "status" }, "");
  const verifications = h("ul", { class: "verifications" });
  const fiches = h("div", { class: "apercus-fiches" });
  const compteurMots = h("span", { class: "aide" });

  /* ---------- Formulaire des informations ---------- */
  const informations = h("div", { class: "formulaire" });
  if (modele === "article") {
    f.titre = texte({ maxlength: 180 });
    f.soustitre = texte({ maxlength: 240 });
    f.slug = texte({ maxlength: 100, spellcheck: "false" });
    f.date = h("input", { type: "date", value: aujourdhui() });
    f.temps_lecture = texte({ maxlength: 40, placeholder: "8 min" });
    f.description = h("textarea", { rows: 3, maxlength: 400 });
    f.meta_title = texte({ maxlength: 180 });
    f.meta_description = h("textarea", { rows: 3, maxlength: 320 });
    for (const nom of ["tags", "disciplines", "categories", "motscles"]) f[nom] = texte();
    informations.append(
      champ("Titre", f.titre), champ("Sous-titre", f.soustitre),
      champ("Adresse (identifiant)", f.slug, "Minuscules, chiffres et tirets."),
      champ("Date de publication", f.date, "Une date future permet de programmer."),
      champ("Temps de lecture", f.temps_lecture, "Rempli automatiquement si vous le laissez vide."),
      champ("Description courte", f.description, "Cartes et recherche du site."),
      champ("Titre pour Google (facultatif)", f.meta_title),
      champ("Description pour Google (facultative)", f.meta_description),
      champ("Tags", f.tags, "Séparés par des virgules."), champ("Disciplines", f.disciplines),
      champ("Catégories", f.categories), champ("Mots-clés", f.motscles));
  } else if (type === "critique") {
    f.titre = texte({ maxlength: 180 });
    f.type = h("select", {}, ["Livre", "Film", "Série"].map((v) => h("option", {}, v)));
    f.auteur = texte({ maxlength: 180 });
    f.soustitre = texte({ maxlength: 240 });
    f.slug = texte({ maxlength: 100, spellcheck: "false" });
    f.date = h("input", { type: "date", value: aujourdhui() });
    f.image = h("input", { type: "file", accept: Object.keys(EXTENSIONS).join(",") });
    f.apercuImage = h("img", { class: "vignette", alt: "Couverture ou affiche actuelle", hidden: true });
    f.categories = choix("Genres et catégories", CATEGORIES.Livre);
    f.disciplines = choix("Disciplines (essais)", DISCIPLINES);
    f.tags = choix("Thèmes", THEMES);
    informations.append(
      champ("Titre de l’œuvre", f.titre), champ("Type", f.type), champ("Auteur, réalisateur ou créateur", f.auteur),
      champ("Sous-titre", f.soustitre), champ("Adresse (identifiant)", f.slug, "Minuscules, chiffres et tirets."),
      champ("Date de publication", f.date, "Une date future permet de programmer."),
      champ("Couverture ou affiche", f.image, "10 Mo au plus."), f.apercuImage,
      f.categories.element, f.disciplines.element, f.tags.element);
    f.type.addEventListener("change", () => f.categories.proposer(CATEGORIES[f.type.value]));
    f.image.addEventListener("change", () => {
      couverture = f.image.files[0] || null;
      montrerCouverture();
    });
  }

  const urlCouverture = { valeur: "" };
  function montrerCouverture() {
    if (!f.apercuImage) return;
    if (urlCouverture.valeur.startsWith("blob:")) URL.revokeObjectURL(urlCouverture.valeur);
    urlCouverture.valeur = couverture ? URL.createObjectURL(couverture) : origine?.donnees.image || "";
    f.apercuImage.hidden = !urlCouverture.valeur;
    if (urlCouverture.valeur) f.apercuImage.src = urlCouverture.valeur;
  }

  /* ---------- Lecture des valeurs ---------- */
  const valeur = (nom) => (f[nom]?.value ?? "").trim();
  function donneesFormulaire() {
    if (modele === "article") {
      return {
        slug: valeur("slug"), titre: valeur("titre"), soustitre: valeur("soustitre"), date: valeur("date"),
        description: valeur("description"), temps_lecture: valeur("temps_lecture"),
        tags: liste(f.tags.value), disciplines: liste(f.disciplines.value), categories: liste(f.categories.value),
        motscles: liste(f.motscles.value), meta_title: valeur("meta_title"), meta_description: valeur("meta_description"),
      };
    }
    if (type === "critique") {
      return {
        slug: valeur("slug"), titre: valeur("titre"), type: f.type.value, auteur: valeur("auteur"), soustitre: valeur("soustitre"),
        tags: f.tags.lire(), disciplines: f.disciplines.lire(), categories: f.categories.lire(), date: valeur("date"),
      };
    }
    return {};
  }
  function remplirFormulaire(d) {
    if (modele === "article") {
      for (const nom of ["slug", "titre", "soustitre", "date", "description", "temps_lecture", "meta_title", "meta_description"]) f[nom].value = d[nom] || "";
      for (const nom of ["tags", "disciplines", "categories", "motscles"]) f[nom].value = (d[nom] || []).join(", ");
    } else if (type === "critique") {
      f.type.value = d.type || "Livre";
      f.categories.proposer(CATEGORIES[f.type.value]);
      for (const nom of ["slug", "titre", "auteur", "soustitre", "date"]) f[nom].value = d[nom] || "";
      for (const nom of ["tags", "disciplines", "categories"]) f[nom].ecrire(d[nom] || []);
    }
  }

  /* ---------- Aperçus et vérifications ---------- */
  const minutes = (mots) => `${Math.max(1, Math.round(mots / MOTS_PAR_MINUTE))} min`;

  function pageApercu(d, corps, notes) {
    const page = h("div");
    const corpsCopie = corps.cloneNode(true);
    corpsCopie.querySelectorAll("img[data-envoi]").forEach((img) => {
      const image = editeur.images.find((i) => i.id === img.dataset.envoi);
      if (image) img.setAttribute("src", image.url);
    });
    if (type === "edito") {
      page.append(h("section", { class: "accueil-edito" }, h("p", { class: "etiquette" }, "Édito"),
        h("div", { class: "lecture-texte" }, ...corpsCopie.childNodes)));
    } else if (modele === "article") {
      page.append(h("article", {},
        h("div", { class: "billet-entete" }, h("h1", {}, d.titre || "Titre de l’article"), h("div", { class: "ornement" }),
          h("p", { class: "sous-titre" }, d.soustitre),
          h("p", { class: "billet-meta" }, h("time", {}, dateFr(d.date)), d.temps_lecture && h("span", {}, `${d.temps_lecture} de lecture`))),
        h("div", { class: "billet-texte" }, ...corpsCopie.childNodes),
        notes.textContent.trim() && h("section", { class: "notes" }, ...notes.cloneNode(true).childNodes)));
    } else {
      page.append(h("main", { class: "critique-section critique-detail" }, h("article", { class: "critique-article" },
        h("header", { class: "billet-entete" },
          h("h1", { class: "critique-titre" }, h("em", {}, d.titre || "Titre de l’œuvre"), d.auteur ? ` — ${d.auteur}` : ""),
          h("div", { class: "ornement" }), d.soustitre && h("p", { class: "sous-titre" }, d.soustitre)),
        h("div", { class: "critique-corps billet-texte" },
          urlCouverture.valeur && h("img", { class: "critique-couverture", src: urlCouverture.valeur, alt: "" }),
          ...corpsCopie.childNodes))));
    }
    return page;
  }

  let caricatures = null;
  fetch("caricatures.json", { cache: "no-store" }).then((r) => r.json()).then((d) => { caricatures = d; if (pret) rafraichir(); }).catch(() => {});

  function fichesApercu(d, corps) {
    if (type === "edito") return [];
    const titre = d.titre || "Titre";
    const url = `${CONFIG.site.replace("https://", "")} › ${NOMS[type].dossier} › ${d.slug || "adresse"}`;
    const titreSeo = modele === "article" ? d.meta_title || `${titre} — La Tortue` : `${titre}${d.auteur ? ` — ${d.auteur}` : ""} — Critique — La Tortue`;
    const descriptionSeo = modele === "article" ? d.meta_description || d.description : corps.textContent.trim().replace(/\s+/g, " ");
    const compte = (libelle, longueur, max) => h("small", { class: longueur > max ? "alerte" : "" }, `${libelle} : ${longueur}/${max}`);
    const resultats = [h("section", { class: "fiche" }, h("h3", {}, "Résultat Google"),
      h("p", { class: "serp-url" }, url), h("p", { class: "serp-titre" }, tronquer(titreSeo, 60)),
      h("p", {}, tronquer(descriptionSeo || "La description apparaîtra ici.", 160)),
      compte("Titre", titreSeo.length, 60), " · ", compte("Description", descriptionSeo.length, 160))];
    if (modele === "article") {
      const numero = caricatures && (caricatures.articles?.[origine?.donnees.slug] || caricatures.prochaine);
      resultats.unshift(h("section", { class: "fiche" }, h("h3", {}, "Carte dans les listes"),
        h("p", { class: "aide" }, dateFr(d.date)), h("p", { class: "serp-titre" }, titre), h("p", {}, d.description || "La description courte apparaîtra ici.")));
      resultats.push(h("section", { class: "fiche" }, h("h3", {}, "Google Actualités et Discover"),
        numero && h("img", { src: `images/caricatures/caricature-${numero}.jpg`, alt: "" }),
        h("p", { class: "serp-titre" }, d.meta_title || titre),
        h("p", { class: "aide" }, `La Tortue · ${dateFr(d.date)}${numero ? ` · caricature n° ${numero}` : ""}`)));
    }
    return resultats;
  }

  /* Contrôle avant publication. bloquant : empêche d'enregistrer. */
  function controler() {
    const d = donneesFormulaire();
    const { corps, notes, controle } = editeur.propre();
    const problemes = [];
    const bloquant = (m) => problemes.push({ m, bloque: true });
    const conseil = (m) => problemes.push({ m, bloque: false });
    if (!corps.textContent.trim() && !corps.querySelector("img")) bloquant("Le texte est vide.");
    if (type !== "edito") {
      if (!d.titre) bloquant("Le titre manque.");
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(d.slug)) bloquant("L’adresse doit contenir des minuscules sans accent, des chiffres et des tirets.");
      if (!d.date) bloquant("La date manque.");
    }
    if (modele === "article") {
      if (!d.soustitre) bloquant("Le sous-titre manque.");
      if (!d.description) bloquant("La description courte manque.");
      if (!d.tags.length) conseil("Aucun tag : l’article sera plus difficile à trouver.");
      if ((d.meta_title || `${d.titre} — La Tortue`).length > 60) conseil("Le titre dépassera 60 caractères dans Google.");
      if ((d.meta_description || d.description).length > 160) conseil("La description dépassera 160 caractères dans Google.");
    }
    if (type === "critique" && !couverture && !origine?.donnees.image) bloquant("La couverture ou l’affiche manque.");
    corps.querySelectorAll("img[data-envoi]").forEach((img) => {
      const image = editeur.images.find((i) => i.id === img.dataset.envoi);
      if (!image) bloquant("Une image du texte n’a plus de fichier : retirez-la puis réinsérez-la.");
      else if (!image.alt.trim()) bloquant(`Description manquante pour l’image « ${image.fichier.name} ».`);
    });
    if (corps.querySelector("img:not([data-envoi])[alt='']")) conseil("Une image déjà publiée n’a pas de description.");
    corps.querySelectorAll("a[href]").forEach((a) => {
      if (!lienSur(a.getAttribute("href")) || /^https?:\/\/[^.]+\/?$/i.test(a.getAttribute("href"))) conseil(`Lien à vérifier : ${a.getAttribute("href")}`);
    });
    if (modele === "article") {
      if (controle.doublons) bloquant("Un même appel de note apparaît deux fois.");
      if (controle.sansNote) bloquant("Un appel de note n’a pas de note.");
      if (controle.orphelines) bloquant("Une note n’est reliée à aucun appel.");
      if (notes.textContent.includes(A_COMPLETER)) bloquant("Une note est à compléter.");
    }
    if (type === "edito" && corps.querySelector("a.footnote-ref")) bloquant("L’édito n’accepte pas les notes de bas de page.");
    return { d, corps, notes, problemes };
  }

  function rafraichir() {
    const { d, corps, notes, problemes } = controler();
    const mots = (corps.textContent.trim().match(/\S+/g) || []).length;
    compteurMots.textContent = `${nombre(mots)} mots · ${minutes(mots)} de lecture`;
    apercu.afficher(pageApercu({ ...d, temps_lecture: d.temps_lecture || (mots ? minutes(mots) : "") }, corps, notes));
    fiches.replaceChildren(...fichesApercu(d, corps));
    verifications.replaceChildren(...(problemes.length
      ? problemes.map((p) => h("li", { class: p.bloque ? "bloque" : "conseil" }, p.m))
      : [h("li", { class: "bon" }, "Tout est prêt.")]));
    publier.textContent = libelleBouton();
    if (type !== "edito") titreEcran.textContent = origine ? `Modifier ${NOMS[type].un}` : NOMS[type].nouveau;
  }

  /* ---------- Brouillon automatique ---------- */
  async function sauverBrouillon() {
    clearTimeout(minuterie);
    if (!modifie) return;
    const d = donneesFormulaire();
    try {
      await enregistrerBrouillon({
        cle, type, maj: Date.now(), titre: d.titre || (type === "edito" ? "Édito" : "Sans titre"),
        slug: origine?.donnees.slug || null, shaOrigine: origine?.sha || null, donnees: d, couverture,
        ...editeur.brut(),
        images: editeur.images.map(({ url, ...reste }) => reste),
      });
      etat.textContent = `Brouillon enregistré sur cet appareil à ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
    } catch (erreur) {
      etat.textContent = `Brouillon non enregistré : ${erreur.message}`;
    }
  }
  function change() {
    if (!pret) return;
    modifie = true;
    clearTimeout(minuterie);
    minuterie = setTimeout(sauverBrouillon, 1200);
    clearTimeout(attenteApercu);
    attenteApercu = setTimeout(rafraichir, 200);
  }

  /* ---------- Publication ---------- */
  const programme = () => type !== "edito" && valeur("date") > aujourdhui() && origine?.etat !== "publie";
  function libelleBouton() {
    if (origine) return origine.etat === "publie" && valeur("date") > aujourdhui() ? "Dépublier et programmer" : "Enregistrer les modifications";
    if (type === "edito") return "Enregistrer l’édito";
    return programme() ? "Programmer" : "Publier";
  }

  async function enregistrer() {
    if (occupe) return;
    if (!jeton()) { annoncer("Connectez-vous d’abord dans les réglages.", "erreur"); return; }
    if (modele === "article" && !valeur("temps_lecture")) {
      const mots = (editeur.zone.textContent.trim().match(/\S+/g) || []).length;
      f.temps_lecture.value = minutes(mots);
    }
    const { d, corps, notes, problemes } = controler();
    const bloquants = problemes.filter((p) => p.bloque);
    if (bloquants.length) {
      rafraichir();
      annoncer(bloquants[0].m, "erreur");
      verifications.scrollIntoView({ block: "center" });
      return;
    }
    const depublier = origine?.etat === "publie" && d.date > aujourdhui();
    if (depublier && !window.confirm("La date est dans le futur : le contenu sera retiré du site jusqu’à cette date. Continuer ?")) return;

    occupe = true;
    publier.disabled = true;
    etat.textContent = "Envoi vers GitHub…";
    try {
      const changements = [];
      const attendus = {};
      const prefixe = type === "edito" ? "" : "../";
      const dejaPris = await arborescence();
      const base = type === "edito" ? "edito" : d.slug;

      // Images insérées dans le texte
      const chemins = new Map();
      corps.querySelectorAll("img[data-envoi]").forEach((img) => {
        const image = editeur.images.find((i) => i.id === img.dataset.envoi);
        if (!chemins.has(image.id)) {
          const radical = `images/${base}-${slugifier(image.fichier.name.replace(/\.[^.]+$/, "")) || "image"}`;
          let chemin = `${radical}.${EXTENSIONS[image.fichier.type]}`;
          for (let n = 2; dejaPris.has(chemin); n += 1) chemin = `${radical}-${n}.${EXTENSIONS[image.fichier.type]}`;
          dejaPris.set(chemin, "");
          chemins.set(image.id, chemin);
          changements.push({ chemin, fichier: image.fichier });
        }
        img.setAttribute("src", prefixe + chemins.get(image.id));
        img.setAttribute("alt", image.alt.trim());
        if (image.largeur) { img.setAttribute("width", image.largeur); img.setAttribute("height", image.hauteur); }
        img.removeAttribute("data-envoi");
        const figure = img.closest("figure");
        const legende = figure?.querySelector("figcaption");
        if (!image.legende.trim()) legende?.remove();
        else if (legende) legende.textContent = image.legende.trim();
        else figure?.append(h("figcaption", {}, image.legende.trim()));
      });

      let chemin;
      let donnees;
      if (type === "edito") {
        chemin = "site-data/edito.json";
        corps.querySelectorAll("img[src^='../images/']").forEach((img) => img.setAttribute("src", img.getAttribute("src").slice(3)));
        corps.querySelectorAll("a").forEach((a) => a.classList.add("lien"));
        donnees = { corps: serialiser(corps), maj: new Date().toISOString() };
        attendus[chemin] = origine?.sha || null;
      } else {
        const etatCible = d.date > aujourdhui() ? "avenir" : "publie";
        // Un contenu à venir dont la date est atteinte sera promu par la génération automatique.
        const dossier = origine && !depublier ? origine.chemin.split("/")[0] : DOSSIERS[type][etatCible];
        chemin = `${dossier}/${d.slug}.json`;
        if (origine) attendus[origine.chemin] = origine.sha;
        else {
          for (const autre of Object.values(DOSSIERS[type])) attendus[`${autre}/${d.slug}.json`] = null;
          if (dejaPris.has(`${NOMS[type].dossier}/${d.slug}.html`)) throw new Error("Une page porte déjà cette adresse.");
        }
        if (origine && origine.chemin !== chemin) {
          attendus[chemin] = null;
          changements.push({ chemin: origine.chemin, supprimer: true });
        }

        if (modele === "article") {
          const items = notes.querySelectorAll("ol > li");
          let publieLe = origine?.donnees.publie_le || "";
          if (dossier === DOSSIERS[type].avenir) publieLe = "";
          else if (!origine) publieLe = new Date().toISOString();
          donnees = {
            ...origine?.donnees, ...d, publie_le: publieLe, corps: serialiser(corps),
            notes: items.length ? `<ol>\n${Array.from(items, (i) => i.outerHTML).join("\n")}\n</ol>` : "",
          };
        } else {
          let image = origine?.donnees.image || "";
          if (couverture) {
            if (!EXTENSIONS[couverture.type] || couverture.size > 10 * 1024 * 1024) throw new Error("Couverture : PNG, JPEG, GIF ou WebP de 10 Mo au plus.");
            const ancienne = image;
            let nouveau = `images-critiques/${d.slug}-couverture.${EXTENSIONS[couverture.type]}`;
            for (let n = 2; dejaPris.has(nouveau); n += 1) nouveau = `images-critiques/${d.slug}-couverture-${n}.${EXTENSIONS[couverture.type]}`;
            image = nouveau;
            changements.push({ chemin: image, fichier: await compresser(couverture, 900) });
            if (ancienne.startsWith("images-critiques/") && dejaPris.has(ancienne)) changements.push({ chemin: ancienne, supprimer: true });
          }
          donnees = { ...origine?.donnees, ...d, critique: serialiser(corps), image };
        }
      }
      changements.push({ chemin, texte: `${JSON.stringify(donnees, null, 2)}\n` });

      const verbe = origine ? "Mise à jour" : programme() ? "Programmation" : "Publication";
      const { fichiers } = await commiter(`${verbe} : ${type} ${type === "edito" ? "" : d.slug}`.trim(), changements, attendus);

      await supprimerBrouillon(cle);
      modifie = false;
      annoncer(chemin.includes("-avenir/")
        ? `Programmé pour le ${dateFr(d.date)} (mise en ligne automatique à 6 h UTC).`
        : "Enregistré. Le site sera à jour dans une à deux minutes.", "succes");

      // On repart de la version enregistrée.
      origine = { chemin, sha: fichiers.get(chemin), etat: chemin.includes("-avenir/") ? "avenir" : "publie", donnees };
      if (type !== "edito") { cle = `${type}:${d.slug}`; f.slug.disabled = true; }
      couverture = null;
      if (f.image) f.image.value = "";
      pret = false;
      editeur.remplir(donnees.corps ?? donnees.critique, donnees.notes);
      montrerCouverture();
      pret = true;
      etat.textContent = "À jour avec GitHub";
      boutonHistorique.hidden = false;
      history.replaceState(null, "", type === "edito" ? "#/edito" : `#/${type}/${d.slug}`);
      rafraichir();
    } catch (erreur) {
      etat.textContent = "";
      annoncer(`Enregistrement impossible : ${erreur.message}`, "erreur");
    } finally {
      occupe = false;
      publier.disabled = false;
    }
  }

  /* ---------- Historique ---------- */
  async function montrerHistorique() {
    try {
      const commits = await historique(origine.chemin);
      const fermer = modale("Versions précédentes",
        h("p", { class: "aide" }, "Une version rappelée est chargée dans l’éditeur ; rien ne change sur le site tant que vous n’enregistrez pas."),
        h("ul", { class: "versions" }, commits.map((c) => h("li", {},
          h("span", {}, `${new Date(c.commit.author.date).toLocaleString("fr-FR")} · ${c.commit.message.split("\n")[0]}`),
          h("button", {
            type: "button", class: "bouton",
            onclick: async () => {
              const fichier = await lireFichier(origine.chemin, c.sha);
              if (!fichier) { annoncer("Version indisponible.", "erreur"); return; }
              charger(JSON.parse(fichier.texte));
              fermer();
              change();
              annoncer("Version rappelée. Enregistrez pour la rétablir.");
            },
          }, "Rappeler")))));
    } catch (erreur) {
      annoncer(erreur.message, "erreur");
    }
  }

  function charger(d) {
    remplirFormulaire(d);
    editeur.remplir(d.corps ?? d.critique ?? "", d.notes || "");
  }

  /* ---------- Mise en page de l'écran ---------- */
  const publier = h("button", { type: "button", class: "bouton bouton--fort", onclick: enregistrer }, "Publier");
  const boutonHistorique = h("button", { type: "button", class: "bouton", hidden: true, onclick: montrerHistorique }, "Historique");
  const atelier = h("div", { class: "atelier", "data-vue": window.innerWidth > 1200 ? "deux" : "texte" });
  const vues = [["texte", "Rédaction"], ["deux", "Côte à côte"], ["apercu", "Aperçu"]];
  const largeurs = [["", "Ordinateur"], ["mobile", "Mobile"]];
  const segment = (options, actif, action, etiquette) => {
    const boutons = options.map(([v, libelle]) => h("button", {
      type: "button", "aria-pressed": String(v === actif),
      onclick: (e) => { boutons.forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget))); action(v); },
    }, libelle));
    return h("div", { class: "segment", role: "group", "aria-label": etiquette }, boutons);
  };

  const titreEcran = h("h1", {}, NOMS[type].nouveau);
  const colonneApercu = h("div", { class: "colonne-apercu" }, apercu.cadre);
  const panneaux = {
    texte: atelier,
    infos: h("div", { class: "infos", hidden: true }, informations, fiches),
  };
  atelier.append(h("div", { class: "colonne-texte" }, editeur.element), colonneApercu);
  const onglets = type === "edito" ? null : segment([["texte", "Texte"], ["infos", "Informations"]], "texte", (v) => {
    panneaux.texte.hidden = v !== "texte";
    panneaux.infos.hidden = v !== "infos";
    rafraichir();
  }, "Étapes");

  const ecran = h("div", { class: "redaction" },
    h("div", { class: "barre-action" },
      titreEcran, onglets,
      segment(vues, atelier.dataset.vue, (v) => { atelier.dataset.vue = v; }, "Disposition"),
      segment(largeurs, "", (v) => { colonneApercu.dataset.largeur = v; }, "Largeur de l’aperçu"),
      h("button", { type: "button", class: "bouton", title: "Plein écran", onclick: () => document.body.classList.toggle("concentration") }, "Plein écran"),
      boutonHistorique, publier),
    h("div", { class: "sous-barre" }, compteurMots, etat),
    panneaux.texte, panneaux.infos,
    h("section", { class: "bloc" }, h("h3", {}, "Vérification avant publication"), verifications));
  racine.replaceChildren(ecran);

  /* ---------- Chargement ---------- */
  const brouillonDemande = mode.brouillon ? await lireBrouillon(mode.brouillon) : null;
  if (brouillonDemande) cle = brouillonDemande.cle;
  const slugDemande = mode.slug || mode.copie || brouillonDemande?.slug;

  if (jeton() && (type === "edito" || slugDemande)) {
    etat.textContent = "Chargement…";
    if (type === "edito") {
      const fichier = await lireFichier("site-data/edito.json");
      if (fichier) {
        origine = { chemin: "site-data/edito.json", sha: fichier.sha, etat: "publie", donnees: JSON.parse(fichier.texte) };
        charger(origine.donnees);
      }
    } else {
      for (const [etatDossier, dossier] of Object.entries(DOSSIERS[type])) {
        const fichier = await lireFichier(`${dossier}/${slugDemande}.json`);
        if (!fichier) continue;
        const donnees = JSON.parse(fichier.texte);
        charger(donnees);
        if (mode.copie) {
          f.slug.value = `${donnees.slug}-copie`;
          f.titre.value = `${donnees.titre} (copie)`;
          f.date.value = aujourdhui();
        } else origine = { chemin: `${dossier}/${slugDemande}.json`, sha: fichier.sha, etat: etatDossier, donnees };
        break;
      }
      if (!origine && !mode.copie && mode.slug) annoncer("Ce contenu n’existe plus sur GitHub.", "erreur");
    }
    etat.textContent = origine ? "À jour avec GitHub" : "";
  } else if (!jeton() && (type === "edito" || slugDemande)) {
    annoncer("Connectez-vous dans les réglages pour charger ce contenu.", "erreur");
  }

  // Brouillon en attente
  const brouillon = brouillonDemande || (mode.slug || type === "edito" ? await lireBrouillon(cle) : null);
  if (brouillon && (mode.brouillon || window.confirm(`Un brouillon du ${new Date(brouillon.maj).toLocaleString("fr-FR")} existe pour ce contenu. Le reprendre ?`))) {
    if (origine && brouillon.shaOrigine && brouillon.shaOrigine !== origine.sha) {
      annoncer("Attention : la version en ligne a changé depuis ce brouillon. L’enregistrer la remplacera.", "erreur");
    }
    remplirFormulaire(brouillon.donnees);
    couverture = brouillon.couverture || null;
    editeur.remplir(brouillon.corps, brouillon.notes, brouillon.images);
    modifie = true;
    etat.textContent = "Brouillon repris";
  }

  if (origine && type !== "edito") { f.slug.disabled = true; slugModifie = true; }
  if (mode.copie || brouillon) slugModifie = true;
  boutonHistorique.hidden = !origine;
  montrerCouverture();

  informations.addEventListener("input", (e) => {
    if (e.target === f.slug) slugModifie = true;
    if (e.target === f.titre && !slugModifie) f.slug.value = slugifier(f.titre.value);
    change();
  });
  informations.addEventListener("change", change);

  // L'aperçu suit le curseur.
  const suivre = () => {
    const selection = window.getSelection();
    if (!ecran.isConnected) { document.removeEventListener("selectionchange", suivre); return; }
    if (atelier.dataset.vue !== "deux" || !selection.rangeCount || !editeur.contient(selection.anchorNode)) return;
    const noeud = selection.anchorNode.nodeType === 1 ? selection.anchorNode : selection.anchorNode.parentElement;
    const boite = editeur.zone.getBoundingClientRect();
    apercu.suivre(Math.min(1, Math.max(0, (noeud.getBoundingClientRect().top - boite.top) / Math.max(1, boite.height))));
  };
  document.addEventListener("selectionchange", suivre);

  pret = true;
  rafraichir();

  return {
    enregistrerBrouillon: sauverBrouillon,
    occupe: () => occupe,
    quitter() { document.body.classList.remove("concentration"); return sauverBrouillon(); },
  };
}
