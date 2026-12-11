// Expression en application : service worker propre au journal et bouton « Installer ».
(() => {
  "use strict";
  if (!("serviceWorker" in navigator)) return;

  const enregistrer = () => navigator.serviceWorker.register("sw.js", { scope: "./" })
    .catch((erreur) => console.warn("Le service worker d’Expression n’a pas pu être enregistré.", erreur));
  if (document.readyState === "complete") enregistrer();
  else window.addEventListener("load", enregistrer);

  const bouton = document.getElementById("installer");
  const aide = document.getElementById("aide-installation");
  if (!bouton) return;

  const installee = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const surIphone = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  // Arrivé depuis le choix « Installer » du site : on guide jusqu'au bouton.
  const demande = new URLSearchParams(window.location.search).has("installer");

  const dire = (texte) => {
    if (!aide) return;
    aide.textContent = texte;
    aide.hidden = !texte;
  };

  // Consigne quand le navigateur ne propose pas lui-même l'installation.
  const consigne = () => (surIphone
    ? "Sur iPhone et iPad : touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil »."
    : "Ce navigateur ne propose pas l’installation. Essayez avec Chrome, Edge ou Safari.");

  let invitation = null;

  // Le bouton est toujours là tant que l'application n'est pas installée : même quand le navigateur
  // ne propose rien (iPhone, Firefox, Safari), il explique alors quoi faire.
  const actualiser = () => { bouton.hidden = installee(); };
  actualiser();
  window.matchMedia("(display-mode: standalone)").addEventListener("change", actualiser);

  window.addEventListener("beforeinstallprompt", (evenement) => {
    evenement.preventDefault();
    invitation = evenement;
    actualiser();
    if (demande) {
      bouton.classList.add("attire");
      bouton.focus();
      dire("Touchez « Installer » pour ajouter Expression à votre appareil.");
    }
  });
  window.addEventListener("appinstalled", () => {
    invitation = null;
    bouton.hidden = true;
    bouton.classList.remove("attire");
    dire("");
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
    await choix.userChoice;
  });

  if (demande && !installee()) {
    if (surIphone) {
      dire(consigne());
    } else {
      // Aucune proposition du navigateur au bout de quelques secondes : il ne sait pas installer.
      setTimeout(() => { if (!invitation) dire(consigne()); }, 3000);
    }
  }
})();
