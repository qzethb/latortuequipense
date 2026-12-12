// Navigation entre les écrans et réglages.
import { CONFIG, $, h, annoncer, lireLocal, ecrireLocal } from "./outils.js";
import { jeton, jetonMemorise, definirJeton, oublierJeton, verifierAcces } from "./github.js";
import { ecranAccueil, ecranListe, ecranCalendrier, ecranCorbeille } from "./gestion.js";
import { ecranRedaction } from "./redaction.js";
import { ecranStatistiques, ecranGoogle, CLE_GOAT, CLE_GOOGLE } from "./statistiques.js";
import { ecranNotes } from "./notes.js";
import { ecranMediatheque, ecranClassement, ecranSauvegarde } from "./bibliotheque.js";
import { ecranExpression, ecranPages } from "./publications.js";

const vue = $("#vue");
let ecran = null; // contrôleur de l'écran affiché
let precedent = "";

function ecranReglages(racine) {
  const champ = (libelle, controle, aide) => h("label", { class: "champ" }, h("span", {}, libelle), controle, h("small", {}, aide));
  const secret = (attributs) => h("input", { type: "password", autocomplete: "off", spellcheck: "false", "data-guillemets": "non", ...attributs });
  const github = secret({ placeholder: jeton() ? "Jeton enregistré (saisissez pour remplacer)" : "" });
  const memoriser = h("input", { type: "checkbox", checked: !jeton() || jetonMemorise() });
  const goat = secret({ placeholder: lireLocal(CLE_GOAT) ? "Clé enregistrée" : "" });
  const google = h("input", { type: "text", spellcheck: "false", value: lireLocal(CLE_GOOGLE) || CONFIG.googleClientId, placeholder: "….apps.googleusercontent.com" });

  const section = (titre, enregistrer, oublier, ...contenu) => h("form", {
    class: "bloc formulaire",
    onsubmit: (e) => { e.preventDefault(); enregistrer(); },
  }, h("h2", {}, titre), ...contenu,
  h("div", { class: "actions" },
    h("button", { type: "submit", class: "bouton bouton--fort" }, "Enregistrer"),
    h("button", { type: "button", class: "bouton", onclick: () => { oublier(); ecranReglages(racine); } }, "Oublier")));

  racine.replaceChildren(
    h("div", { class: "barre-action" }, h("h1", {}, "Réglages")),
    section("GitHub (indispensable)", async () => {
      if (github.value.trim()) definirJeton(github.value, memoriser.checked);
      else if (jeton()) definirJeton(jeton(), memoriser.checked);
      try {
        await verifierAcces();
        annoncer("Connexion vérifiée.", "succes");
        etatConnexion();
        location.hash = "#/";
      } catch (erreur) { annoncer(erreur.message, "erreur"); }
    }, () => { oublierJeton(); etatConnexion(); },
    champ("Jeton à granularité fine", github, `Limité au dépôt ${CONFIG.proprietaire}/${CONFIG.depot} : « Contents : Read and write », et « Actions : Read » pour suivre les mises en ligne.`),
    h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener noreferrer" }, "Créer un jeton"),
    h("label", { class: "case" }, memoriser, "Se souvenir sur cet appareil")),
    section("GoatCounter (fréquentation)", () => {
      if (goat.value.trim()) ecrireLocal(CLE_GOAT, goat.value.trim());
      annoncer("Clé enregistrée sur cet appareil.", "succes");
    }, () => ecrireLocal(CLE_GOAT, ""),
    champ("Clé API", goat, "Créez-la avec le seul droit de lecture des statistiques.")),
    section("Google Search Console", () => {
      ecrireLocal(CLE_GOOGLE, google.value.trim());
      annoncer("ID enregistré sur cet appareil.", "succes");
    }, () => ecrireLocal(CLE_GOOGLE, ""),
    champ("ID client OAuth", google, "L’ID seulement, jamais le code secret.")));
}

function etatConnexion() {
  const zone = $("#connexion");
  zone.textContent = jeton() ? "Connecté à GitHub" : "Non connecté";
  zone.dataset.etat = jeton() ? "ok" : "absent";
}

const ROUTES = {
  "": (r) => ecranAccueil(r),
  articles: (r) => ecranListe(r, "article"),
  critiques: (r) => ecranListe(r, "critique"),
  vulgarisations: (r) => ecranListe(r, "vulgarisation"),
  edito: (r) => ecranRedaction(r, "edito", {}),
  calendrier: (r) => ecranCalendrier(r),
  corbeille: (r) => ecranCorbeille(r),
  statistiques: (r) => ecranStatistiques(r),
  google: (r) => ecranGoogle(r),
  notes: (r) => ecranNotes(r),
  mediatheque: (r) => ecranMediatheque(r),
  classement: (r) => ecranClassement(r),
  sauvegarde: (r) => ecranSauvegarde(r),
  expression: (r) => ecranExpression(r),
  pages: (r) => ecranPages(r),
  reglages: (r) => ecranReglages(r),
};

async function naviguer() {
  const adresse = location.hash.startsWith("#/") ? location.hash.slice(2) : "";
  if (ecran?.occupe?.() || (ecran?.modifie?.() && !window.confirm("Abandonner les modifications non enregistrées ?"))) {
    history.replaceState(null, "", precedent);
    return;
  }
  await ecran?.quitter?.();
  ecran = null;
  precedent = location.hash || "#/";

  const [nom, a, b] = adresse.split("/").map(decodeURIComponent);
  document.querySelectorAll("#menu a").forEach((lien) => {
    const cible = lien.getAttribute("href").slice(2);
    const actif = cible === nom || cible === `${nom}s`;
    if (actif) lien.setAttribute("aria-current", "page");
    else lien.removeAttribute("aria-current");
  });

  // Chaque navigation a son propre conteneur : un chargement tardif n'écrase pas l'écran suivant.
  const racine = h("div", {});
  vue.replaceChildren(racine);
  document.body.classList.remove("menu-ouvert");
  try {
    let resultat;
    if (nom === "article" || nom === "critique" || nom === "vulgarisation") {
      const mode = a === "nouveau" ? { nouveau: true } : a === "copie" ? { copie: b } : a === "brouillon" ? { brouillon: b } : { slug: a };
      resultat = ecranRedaction(racine, nom, mode);
    } else resultat = (ROUTES[nom] || ROUTES[""])(racine);
    resultat = await resultat;
    if (racine.isConnected) ecran = resultat || null;
  } catch (erreur) {
    annoncer(erreur.message, "erreur");
    racine.append(h("p", { class: "alerte" }, erreur.message));
  }
  document.title = `${racine.querySelector("h1")?.textContent || "Administration"} — La Tortue`;
}

$("#bouton-menu").addEventListener("click", () => document.body.classList.toggle("menu-ouvert"));
window.addEventListener("hashchange", () => { if (location.hash.startsWith("#/")) naviguer(); });
window.addEventListener("beforeunload", (e) => {
  ecran?.enregistrerBrouillon?.();
  if (ecran?.occupe?.() || ecran?.modifie?.()) { e.preventDefault(); e.returnValue = ""; }
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); ecran?.enregistrerBrouillon?.(); }
});

etatConnexion();
naviguer();
