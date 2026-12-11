// Expression en application : service worker propre au journal, notifications et bouton « Installer ».
(() => {
  "use strict";
  if (!("serviceWorker" in navigator)) return;

  const enregistrer = () => navigator.serviceWorker.register("sw.js", { scope: "./" })
    .catch((erreur) => console.warn("Le service worker d’Expression n’a pas pu être enregistré.", erreur));
  if (document.readyState === "complete") enregistrer();
  else window.addEventListener("load", enregistrer);

  /* ---- Notifications d'Expression (canal « expression ») ------------------------ */

  const config = window.TORTUE_PWA;
  const boutonNotifications = document.getElementById("notifications");
  const CANAL = "expression";
  const CLE_SYNCHRO = "expression-push-synchro";
  const UN_JOUR = 24 * 60 * 60 * 1000;

  const registration = () => Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, rejeter) => setTimeout(() => rejeter(new Error("Délai dépassé")), 6000)),
  ]);
  const envoyer = async (chemin, corps) => {
    const reponse = await fetch(`${config.api}/${chemin}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
    });
    if (!reponse.ok) throw new Error(`Réponse ${reponse.status} du serveur de notifications`);
  };
  const noterSynchro = () => {
    try { localStorage.setItem(CLE_SYNCHRO, String(Date.now())); } catch (erreur) { /* navigation privée */ }
  };

  async function actualiserNotifications() {
    if (Notification.permission === "denied") {
      boutonNotifications.hidden = true;
      return;
    }
    let abonne = false;
    try { abonne = Boolean(await (await registration()).pushManager.getSubscription()) && Notification.permission === "granted"; } catch (erreur) { /* pas encore prêt */ }
    boutonNotifications.hidden = false;
    boutonNotifications.setAttribute("aria-pressed", String(abonne));
    boutonNotifications.title = abonne ? "Notifications activées : toucher pour les désactiver" : "Être prévenu à la sortie d’un nouveau numéro";
    return abonne;
  }

  async function basculerNotifications() {
    boutonNotifications.disabled = true;
    try {
      const reg = await registration();
      const abonnement = await reg.pushManager.getSubscription();
      if (abonnement && Notification.permission === "granted") {
        const { endpoint } = abonnement;
        await abonnement.unsubscribe();
        await envoyer("desabonner", { endpoint }).catch(() => {});
      } else {
        // La demande d'autorisation doit partir d'un geste du lecteur : ici, ce clic.
        if ((await Notification.requestPermission()) === "granted") {
          const nouvel = abonnement || await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: config.cleVersOctets(config.cleVapid),
          });
          try {
            await envoyer("abonner", { ...nouvel.toJSON(), canal: CANAL });
          } catch (erreur) {
            await nouvel.unsubscribe().catch(() => {});
            throw erreur;
          }
          noterSynchro();
        }
      }
    } catch (erreur) {
      console.warn("Notifications d’Expression : échec.", erreur);
    } finally {
      boutonNotifications.disabled = false;
      actualiserNotifications();
    }
  }

  if (boutonNotifications && config && "PushManager" in window && "Notification" in window) {
    boutonNotifications.addEventListener("click", basculerNotifications);
    actualiserNotifications().then(async (abonne) => {
      // Une fois par jour, on rappelle au serveur que cet appareil est abonné.
      let derniere = 0;
      try { derniere = Number(localStorage.getItem(CLE_SYNCHRO)) || 0; } catch (erreur) { /* navigation privée */ }
      if (!abonne || Date.now() - derniere < UN_JOUR) return;
      const abonnement = await (await registration()).pushManager.getSubscription();
      if (abonnement) { await envoyer("abonner", { ...abonnement.toJSON(), canal: CANAL }); noterSynchro(); }
    }).catch(() => {});
  }

  /* ---- Installation -------------------------------------------------------------- */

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
