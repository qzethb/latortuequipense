// Réglages et outils partagés par les pages (pwa.js, expression/appli.js) et par les service workers.
// La clé VAPID publique est faite pour être publique : seule la clé privée est secrète
// (elle reste dans les secrets GitHub, jamais dans ce dépôt).
(function (portee) {
  "use strict";

  const API = "/api/push";
  const CLE_VAPID = "BB0VuBf0SNND2iwiOoSjgWTtqn5FYqLfQHjJGC_xnP-bmEx92rS038nG0Zw8VujGgsjpKI1gRT6JgHQFhK8qBw4";
  const UN_JOUR = 24 * 60 * 60 * 1000;

  // La clé VAPID s'écrit en base64 « URL-safe » ; le navigateur la veut en octets.
  function cleVersOctets(cle) {
    const rembourrage = "=".repeat((4 - (cle.length % 4)) % 4);
    const binaire = atob((cle + rembourrage).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binaire, (caractere) => caractere.charCodeAt(0));
  }

  const lire = (cle) => { try { return localStorage.getItem(cle); } catch (e) { return null; } };
  const ecrire = (cle, valeur) => {
    try {
      if (valeur === null) localStorage.removeItem(cle); else localStorage.setItem(cle, valeur);
    } catch (e) { /* navigation privée */ }
  };

  // Notifications d'une application, pour un canal (« tortue » ou « expression »).
  // Chaque service worker a son propre abonnement : on s'abonne donc toujours depuis la page de l'application.
  function notifications(canal) {
    const cleSynchro = `${canal}-push-synchro`;
    const possible = "serviceWorker" in navigator && "PushManager" in portee && "Notification" in portee;

    const registration = () => Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, rejeter) => setTimeout(() => rejeter(new Error("Délai dépassé")), 6000)),
    ]);
    const abonnement = async () => (await registration()).pushManager.getSubscription();

    async function envoyer(chemin, corps) {
      const reponse = await fetch(`${API}/${chemin}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corps),
      });
      if (!reponse.ok) throw new Error(`Réponse ${reponse.status} du serveur de notifications`);
    }

    const declarer = async (abo) => {
      await envoyer("abonner", { ...abo.toJSON(), canal });
      ecrire(cleSynchro, String(Date.now()));
    };

    return {
      possible,

      // « actif », « inactif », « bloque » ou « indisponible ».
      async etat() {
        if (!possible) return "indisponible";
        if (Notification.permission === "denied") return "bloque";
        try {
          return (await abonnement()) && Notification.permission === "granted" ? "actif" : "inactif";
        } catch (e) {
          return "inactif";
        }
      },

      // À appeler depuis un geste du lecteur (le clic sur le bouton) : c'est la règle des navigateurs.
      async activer() {
        if ((await Notification.requestPermission()) !== "granted") return;
        const reg = await registration();
        const abo = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: cleVersOctets(CLE_VAPID),
        });
        try {
          await declarer(abo);
        } catch (erreur) {
          // Le serveur n'a rien enregistré : on n'en garde pas de trace dans le navigateur.
          await abo.unsubscribe().catch(() => {});
          throw erreur;
        }
      },

      async desactiver() {
        const abo = await abonnement();
        if (!abo) return;
        const { endpoint } = abo;
        await abo.unsubscribe();
        await envoyer("desabonner", { endpoint }).catch(() => {});
      },

      // Une fois par jour, on rappelle au serveur que cet appareil est abonné (liste perdue, abonnement renouvelé).
      async resynchroniser() {
        if (!possible || Notification.permission !== "granted") return;
        if (Date.now() - (Number(lire(cleSynchro)) || 0) < UN_JOUR) return;
        const abo = await abonnement();
        if (abo) await declarer(abo);
      },
    };
  }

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
    api: API,
    cleVapid: CLE_VAPID,
    cleVersOctets,
    notifications,
    installation,
    estInstalle,
  });
})(self);
