// Expression en application : service worker propre au journal, notifications (canal « expression »)
// et bouton « Installer ». Les outils communs sont dans /pwa-config.js.
(() => {
  "use strict";

  const config = window.TORTUE_PWA;
  const APPLI = "expression";
  const aide = document.getElementById("aide-installation");
  const titreApplication = document.getElementById("titre-application");
  const surIphone = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const dire = (texte) => {
    if (!aide) return;
    aide.textContent = texte;
    aide.hidden = !texte;
  };

  // Tant qu'un bouton de la rubrique « Application » est visible, on garde son titre.
  const actualiserTitre = () => {
    if (!titreApplication) return;
    titreApplication.hidden = !document.querySelector("#installer:not([hidden]), #notifications:not([hidden])");
  };

  if (!("serviceWorker" in navigator) || !config) return;

  const enregistrer = () => navigator.serviceWorker.register("sw.js", { scope: "./" })
    .catch((erreur) => console.warn("Le service worker d’Expression n’a pas pu être enregistré.", erreur));
  if (document.readyState === "complete") enregistrer();
  else window.addEventListener("load", enregistrer);

  /* ---- Notifications ------------------------------------------------------------ */

  const boutonNotifications = document.getElementById("notifications");
  const push = config.notifications(APPLI);

  async function actualiserNotifications() {
    const etat = await push.etat();
    boutonNotifications.setAttribute("aria-pressed", String(etat === "actif"));
    boutonNotifications.title = etat === "actif"
      ? "Notifications activées : toucher pour les désactiver"
      : "Être prévenu à la sortie d’un nouveau numéro";
    return etat;
  }

  // Le bouton reste visible dans tous les cas : quand le navigateur ne peut pas, il explique pourquoi.
  async function basculerNotifications() {
    boutonNotifications.disabled = true;
    dire("");
    try {
      const etat = await push.etat();
      if (etat === "bloque") {
        dire("Les notifications sont bloquées pour ce site : autorisez-les dans les réglages de votre navigateur.");
      } else if (etat === "indisponible") {
        dire(surIphone && !config.estInstalle()
          ? "Sur iPhone et iPad, installez d’abord Expression (« Installer » ci-dessus), puis ouvrez-la depuis l’écran d’accueil pour activer les notifications."
          : "Ce navigateur ne permet pas les notifications. Essayez avec Chrome, Edge ou Safari.");
      } else if (etat === "actif") {
        await push.desactiver();
      } else {
        await push.activer();
      }
    } catch (erreur) {
      console.warn("Notifications d’Expression : échec.", erreur);
      dire("Impossible de modifier les notifications pour le moment. Réessayez plus tard.");
    } finally {
      boutonNotifications.disabled = false;
      actualiserNotifications();
    }
  }

  if (boutonNotifications) {
    boutonNotifications.hidden = false;
    boutonNotifications.addEventListener("click", basculerNotifications);
    actualiserNotifications().then(() => push.resynchroniser()).catch(() => {});
  }

  /* ---- Installation -------------------------------------------------------------- */

  const bouton = document.getElementById("installer");
  if (bouton) {
    // Arrivé depuis le choix « Installer » du site : on guide jusqu'au bouton.
    const demande = new URLSearchParams(window.location.search).has("installer");
    let invitation = null;

    // Le bouton disparaît dès qu'Expression est installée (ou que le lecteur a accepté de l'installer).
    // Tant qu'elle ne l'est pas, il reste là même si le navigateur ne propose rien : il explique alors quoi faire.
    const actualiser = () => {
      bouton.hidden = config.installation.installee(APPLI);
      if (bouton.hidden) bouton.classList.remove("attire");
      actualiserTitre();
    };
    const consigne = () => (surIphone
      ? "Sur iPhone et iPad : touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil »."
      : "Ce navigateur ne propose pas l’installation. Essayez avec Chrome, Edge ou Safari.");

    if (config.estInstalle()) config.installation.noter(APPLI);
    actualiser();
    window.matchMedia("(display-mode: standalone)").addEventListener("change", actualiser);

    window.addEventListener("beforeinstallprompt", (evenement) => {
      evenement.preventDefault();
      invitation = evenement;
      // Le navigateur propose l'installation : Expression n'est donc pas (ou plus) installée.
      config.installation.oublier(APPLI);
      actualiser();
      if (demande) {
        bouton.classList.add("attire");
        bouton.focus();
        dire("Touchez « Installer » pour ajouter Expression à votre appareil.");
      }
    });
    window.addEventListener("appinstalled", () => {
      invitation = null;
      config.installation.noter(APPLI);
      dire("");
      actualiser();
    });

    bouton.addEventListener("click", async () => {
      if (!invitation) {
        dire(consigne());
        return;
      }
      const choix = invitation;
      invitation = null;
      dire("");
      await choix.prompt();
      if ((await choix.userChoice).outcome === "accepted") {
        config.installation.noter(APPLI);
        actualiser();
      }
    });

    if (demande && !config.installation.installee(APPLI)) {
      if (surIphone) dire(consigne());
      // Aucune proposition du navigateur au bout de quelques secondes : il ne sait pas installer.
      else setTimeout(() => { if (!invitation) dire(consigne()); }, 3000);
    }
  } else {
    actualiserTitre();
  }
})();
