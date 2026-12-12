// La Tortue en application : service worker et installation.
// Chargé par menu.js sur toutes les pages (après pwa-config.js). Sans effet, et sans erreur,
// sur un navigateur qui ne sait pas faire.
(() => {
  "use strict";

  const config = window.TORTUE_PWA;
  if (!config || !("serviceWorker" in navigator)) return;

  const APPLI = "tortue"; // Expression a son propre canal : voir expression/appli.js
  const installation = config.installation;

  const surIphone = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const AIDE_IPHONE = "Sur iPhone et iPad : touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil ». "
    + "Ouvrez ensuite La Tortue depuis l’écran d’accueil.";

  /* ---- Service worker ---------------------------------------------------- */

  const enregistrer = () => navigator.serviceWorker.register("/sw.js", { scope: "/" })
    .catch((erreur) => console.warn("Le service worker n’a pas pu être enregistré.", erreur));

  if (document.readyState === "complete") enregistrer();
  else window.addEventListener("load", enregistrer);

  // Dans l'application installée, La Tortue est évidemment installée.
  if (config.estInstalle()) installation.noter(APPLI);

  /* ---- Boutons ------------------------------------------------------------ */

  let invitation = null; // l'événement « beforeinstallprompt » gardé pour plus tard
  const commandes = [];

  function creerCommande(type, racine) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "pwa-bouton";
    bouton.hidden = true;

    const statut = document.createElement("p");
    statut.className = "pwa-statut";
    statut.setAttribute("role", "status");

    racine.hidden = true;
    racine.append(bouton, statut);

    const commande = { type, racine, bouton, statut, message: "" };
    bouton.addEventListener("click", () => cliquer(commande));
    commandes.push(commande);
  }

  /* ---- Fenêtre « Quelle application installer ? » --------------------------- */

  // Un navigateur n'installe que l'application de la page où l'on se trouve : pour proposer
  // La Tortue ou Expression, on ouvre cette fenêtre, et « Expression » mène à sa propre page.
  const APPLIS = [
    { id: "tortue", nom: "La Tortue", detail: "Articles et critiques", icone: "/favicon/icone-ronde-192.png" },
    { id: "expression", nom: "Expression", detail: "Journal de Sciences Po Aix", icone: "/expression/icones/icone-ronde-192.png" },
  ];
  let fenetreChoix = null;
  let commandeOuvrante = null;

  function creerFenetreChoix() {
    const fenetre = document.createElement("dialog");
    fenetre.className = "pwa-fenetre";
    fenetre.setAttribute("aria-labelledby", "pwa-fenetre-titre");

    const titre = document.createElement("h2");
    titre.id = "pwa-fenetre-titre";
    titre.textContent = "Quelle application installer ?";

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

    fenetre.append(titre, tuiles, fermer);
    document.body.append(fenetre);
    return fenetre;
  }

  function ouvrirChoix(commande) {
    if (!fenetreChoix) fenetreChoix = creerFenetreChoix();
    commandeOuvrante = commande;
    commande.message = "";
    // Une application déjà installée n'est plus proposée ; La Tortue ne l'est que si ce navigateur sait l'installer.
    for (const appli of APPLIS) {
      const tuile = fenetreChoix.querySelector(`[data-appli="${appli.id}"]`);
      const deja = installation.installee(appli.id);
      const disponible = appli.id === "tortue" ? Boolean(invitation || surIphone) : true;
      tuile.disabled = deja || !disponible;
      tuile.querySelector(".pwa-tuile-detail").textContent = deja ? "Déjà installée"
        : disponible ? appli.detail : "Non proposée par ce navigateur";
    }
    fenetreChoix.showModal();
  }

  async function choisirAppli(appli) {
    const commande = commandeOuvrante;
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
        if ((await evenement.userChoice).outcome === "accepted") installation.noter(APPLI);
      } else if (commande) {
        commande.message = AIDE_IPHONE;
      }
    } catch (erreur) {
      console.warn("Installation : échec.", erreur);
    }
    afficher();
  }

  function regler(commande, bouton, statut = "") {
    commande.bouton.hidden = !bouton;
    if (bouton) commande.bouton.textContent = bouton;
    commande.statut.textContent = commande.message || statut;
    commande.racine.hidden = !bouton && !commande.statut.textContent;
  }

  function afficherInstallation(commande) {
    // « onbeforeinstallprompt » existe dans tout navigateur capable d'installer, même quand
    // La Tortue est déjà installée : Expression reste alors proposée.
    // Le bouton disparaît quand les deux applications sont installées.
    const peutInstaller = invitation || surIphone || "onbeforeinstallprompt" in window;
    const toutesInstallees = APPLIS.every((appli) => installation.installee(appli.id));
    if (toutesInstallees || !peutInstaller) return regler(commande, "");
    commande.bouton.title = "Installer une application";
    commande.bouton.setAttribute("aria-haspopup", "dialog");
    return regler(commande, "Installer");
  }

  function afficher() {
    for (const commande of commandes) afficherInstallation(commande);
  }

  function cliquer(commande) {
    ouvrirChoix(commande);
  }

  function monter() {
    // Pied de page : sous « S'abonner », dans la liste de la colonne Newsletter, comme les autres liens.
    const liste = document.querySelector('.pied nav[aria-label="Newsletter"] ul');
    if (!liste) return;
    const element = document.createElement("li");
    element.className = "pwa-item";
    liste.append(element);
    creerCommande("installation", element);
  }

  window.addEventListener("beforeinstallprompt", (evenement) => {
    evenement.preventDefault();
    invitation = evenement;
    installation.oublier(APPLI); // le navigateur la propose : elle n'est pas (ou plus) installée
    afficher();
  });
  window.addEventListener("appinstalled", () => {
    invitation = null;
    installation.noter(APPLI);
    afficher();
  });

  function demarrer() {
    monter();
    afficher();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer);
  else demarrer();
})();
