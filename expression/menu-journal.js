// Menu du journal : un bouton « Menu » ouvre le panneau des options (son, agrandir, plein écran, PDF,
// installation, notifications). Les boutons gardent leurs identifiants : liseuse.js et appli.js n'ont rien à savoir.
(() => {
  "use strict";

  const bouton = document.getElementById("ouvrir-menu");
  const menu = document.getElementById("menu");
  if (!bouton || !menu) return;

  const ouvrir = (oui) => {
    menu.hidden = !oui;
    bouton.setAttribute("aria-expanded", String(oui));
  };

  bouton.addEventListener("click", () => ouvrir(menu.hidden));

  // Les actions qui changent l'écran referment le panneau ; le son et les notifications restent ouverts :
  // on voit tout de suite leur nouvel état. « Installer » ne referme que si le navigateur propose lui-même
  // l'installation ; sinon une consigne s'écrit sous le bouton et le panneau reste ouvert pour qu'on la lise.
  const REFERMENT = new Set(["zoom", "plein-ecran", "telecharger"]);
  const consigne = document.getElementById("aide-installation");
  menu.addEventListener("click", (evenement) => {
    const commande = evenement.target.closest("button, a");
    if (!commande) return;
    if (REFERMENT.has(commande.id)) setTimeout(() => ouvrir(false), 0);
    else if (commande.id === "installer") setTimeout(() => { if (!consigne || consigne.hidden) ouvrir(false); }, 50);
  });

  // Un clic ailleurs, ou la touche Échap, referme le panneau (ouvrir la présentation du titre aussi).
  document.addEventListener("pointerdown", (evenement) => {
    if (!menu.hidden && !menu.contains(evenement.target) && !bouton.contains(evenement.target)) ouvrir(false);
  });
  document.addEventListener("keydown", (evenement) => {
    if (evenement.key === "Escape" && !menu.hidden) {
      ouvrir(false);
      bouton.focus();
    }
  });

  // Arrivé par « Installer » depuis le site : le bouton à mettre en avant est dans le menu, on l'ouvre.
  if (new URLSearchParams(window.location.search).has("installer")) ouvrir(true);
})();
