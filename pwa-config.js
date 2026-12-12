// Outils partagés par les pages (pwa.js, expression/appli.js) : mémoire de l'installation de l'application.
(function (portee) {
  "use strict";

  const lire = (cle) => { try { return localStorage.getItem(cle); } catch (e) { return null; } };
  const ecrire = (cle, valeur) => {
    try {
      if (valeur === null) localStorage.removeItem(cle); else localStorage.setItem(cle, valeur);
    } catch (e) { /* navigation privée */ }
  };

  // Mémoire de l'installation. Un navigateur ne dit pas si l'appli est installée quand on est dans un onglet :
  // on le retient dès que le lecteur accepte, et on l'oublie si le navigateur la propose de nouveau
  // (signe qu'elle a été désinstallée).
  const installation = {
    installee: (appli) => lire(`${appli}-installee`) === "1",
    noter: (appli) => ecrire(`${appli}-installee`, "1"),
    oublier: (appli) => ecrire(`${appli}-installee`, null),
  };

  function estInstalle() {
    return portee.matchMedia && (portee.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true);
  }

  portee.TORTUE_PWA = Object.freeze({
    installation,
    estInstalle,
  });
})(self);
