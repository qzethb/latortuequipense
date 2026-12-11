// La Tortue en application : service worker (lecture hors connexion) et bouton « Installer ».
// Chargé par menu.js sur toutes les pages. Sans effet, et sans erreur, sur un navigateur qui ne sait pas faire.
(() => {
  "use strict";

  if (!("serviceWorker" in navigator)) return;

  const surIphone = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installee = () => window.matchMedia("(display-mode: standalone)").matches
    || navigator.standalone === true;

  const AIDE_IPHONE = "Sur iPhone et iPad : touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil ».";

  /* ---- Service worker ---------------------------------------------------- */

  const enregistrer = () => navigator.serviceWorker.register("/sw.js", { scope: "/" })
    .catch((erreur) => console.warn("Le service worker n’a pas pu être enregistré.", erreur));

  if (document.readyState === "complete") enregistrer();
  else window.addEventListener("load", enregistrer);

  /* ---- Bouton « Installer » ----------------------------------------------- */

  let invitation = null; // l'événement « beforeinstallprompt » gardé pour plus tard
  let message = "";
  let racine = null;
  let bouton = null;
  let statut = null;

  function creerBouton() {
    // Dans le pied de page, sous « S'abonner », dans la liste de la colonne Newsletter, comme un lien.
    const liste = document.querySelector('.pied nav[aria-label="Newsletter"] ul');
    if (!liste) return;

    racine = document.createElement("li");
    racine.className = "pwa-item";
    racine.hidden = true;

    bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "pwa-bouton";
    bouton.textContent = "Installer";
    bouton.title = "Installer une application";
    bouton.setAttribute("aria-haspopup", "dialog");
    bouton.addEventListener("click", ouvrirChoix);

    statut = document.createElement("p");
    statut.className = "pwa-statut";
    statut.setAttribute("role", "status");

    racine.append(bouton, statut);
    liste.append(racine);
  }

  function afficher() {
    if (!racine) return;
    // « onbeforeinstallprompt » existe dans tout navigateur capable d'installer, même quand
    // La Tortue est déjà installée : Expression reste alors proposée.
    const peutInstaller = invitation || surIphone || "onbeforeinstallprompt" in window;
    bouton.hidden = installee() || !peutInstaller;
    statut.textContent = bouton.hidden ? "" : message;
    racine.hidden = bouton.hidden;
  }

  /* ---- Fenêtre « Quelle application installer ? » --------------------------- */

  // Un navigateur n'installe que l'application de la page où l'on se trouve : pour proposer
  // La Tortue ou Expression, on ouvre cette fenêtre, et « Expression » mène à sa propre page.
  const APPLIS = [
    { id: "tortue", nom: "La Tortue", detail: "Articles et critiques", icone: "/favicon/web-app-manifest-192x192.png" },
    { id: "expression", nom: "Expression", detail: "Journal de Sciences Po Aix", icone: "/expression/icones/icone-192.png" },
  ];
  let fenetreChoix = null;

  function creerFenetreChoix() {
    const fenetre = document.createElement("dialog");
    fenetre.className = "pwa-fenetre";
    fenetre.setAttribute("aria-labelledby", "pwa-fenetre-titre");

    const titre = document.createElement("h2");
    titre.id = "pwa-fenetre-titre";
    titre.textContent = "Quelle application installer ?";
    const explication = document.createElement("p");
    explication.textContent = "Chacune s’installe séparément, avec son propre logo.";

    const tuiles = document.createElement("div");
    tuiles.className = "pwa-tuiles";
    for (const appli of APPLIS) {
      const tuile = document.createElement("button");
      tuile.type = "button";
      tuile.className = `pwa-tuile pwa-tuile--${appli.id}`;
      tuile.dataset.appli = appli.id;

      const image = document.createElement("img");
      image.src = appli.icone;
      image.alt = "";
      image.width = 72;
      image.height = 72;
      const nom = document.createElement("span");
      nom.className = "pwa-tuile-nom";
      nom.textContent = appli.nom;
      const detail = document.createElement("span");
      detail.className = "pwa-tuile-detail";
      detail.textContent = appli.detail;

      tuile.append(image, nom, detail);
      tuile.addEventListener("click", () => choisirAppli(appli.id));
      tuiles.append(tuile);
    }

    const fermer = document.createElement("button");
    fermer.type = "button";
    fermer.className = "pwa-bouton pwa-fermer";
    fermer.textContent = "Fermer";
    fermer.addEventListener("click", () => fenetre.close());
    // Un clic en dehors de la fenêtre la ferme aussi.
    fenetre.addEventListener("click", (evenement) => { if (evenement.target === fenetre) fenetre.close(); });

    fenetre.append(titre, explication, tuiles, fermer);
    document.body.append(fenetre);
    return fenetre;
  }

  function ouvrirChoix() {
    if (!fenetreChoix) fenetreChoix = creerFenetreChoix();
    message = "";
    // La Tortue n'est proposée que si ce navigateur sait l'installer maintenant (sinon : déjà installée).
    const tortue = fenetreChoix.querySelector('[data-appli="tortue"]');
    const disponible = Boolean(invitation || surIphone);
    tortue.disabled = !disponible;
    tortue.querySelector(".pwa-tuile-detail").textContent = disponible
      ? "Articles et critiques"
      : "Déjà installée, ou non proposée ici";
    fenetreChoix.showModal();
  }

  async function choisirAppli(appli) {
    fenetreChoix.close();
    if (appli === "expression") {
      window.location.href = "/expression/?installer=1";
      return;
    }
    try {
      if (invitation) {
        const evenement = invitation;
        invitation = null;
        await evenement.prompt();
        await evenement.userChoice;
      } else {
        message = AIDE_IPHONE;
      }
    } catch (erreur) {
      console.warn("Installation : échec.", erreur);
    }
    afficher();
  }

  window.addEventListener("beforeinstallprompt", (evenement) => {
    evenement.preventDefault();
    invitation = evenement;
    afficher();
  });
  window.addEventListener("appinstalled", () => {
    invitation = null;
    afficher();
  });
  window.matchMedia("(display-mode: standalone)").addEventListener("change", afficher);

  function demarrer() {
    creerBouton();
    afficher();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer);
  else demarrer();
})();
