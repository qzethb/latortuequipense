// La Tortue en application : service worker et installation.
// Chargé par menu.js sur toutes les pages (après pwa-config.js). Sans effet, et sans erreur,
// sur un navigateur qui ne sait pas faire.
(() => {
  "use strict";

  const config = window.TORTUE_PWA;
  if (!config || !("serviceWorker" in navigator)) return;

  const APPLI = "tortue";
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
    bouton.addEventListener("click", () => installer(commande));
    commandes.push(commande);
  }

  /* ---- Installation -------------------------------------------------------- */

  async function installer(commande) {
    commande.message = "";
    try {
      if (invitation) {
        const evenement = invitation;
        invitation = null;
        await evenement.prompt();
        if ((await evenement.userChoice).outcome === "accepted") installation.noter(APPLI);
      } else if (surIphone) {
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
    if (installation.installee(APPLI) || !(invitation || surIphone)) return regler(commande, "");
    commande.bouton.title = "Installer l’application";
    return regler(commande, "Installer");
  }

  function afficher() {
    for (const commande of commandes) afficherInstallation(commande);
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
