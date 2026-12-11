// La Tortue en application : service worker, installation et notifications.
// Chargé par menu.js sur toutes les pages (après pwa-config.js). Sans effet, et sans erreur,
// sur un navigateur qui ne sait pas faire.
(() => {
  "use strict";

  const config = window.TORTUE_PWA;
  if (!config || !("serviceWorker" in navigator)) return;

  // Cette appli reçoit les notifications de La Tortue ; Expression a son propre canal.
  const CANAL = "tortue";
  const CLE_SYNCHRO = "la-tortue-push-synchro";
  const UN_JOUR = 24 * 60 * 60 * 1000;
  const DELAI_MS = 6000;

  const surIphone = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installee = () => window.matchMedia("(display-mode: standalone)").matches
    || navigator.standalone === true;
  const pushPossible = "PushManager" in window && "Notification" in window;

  const AIDE_IPHONE = "Sur iPhone et iPad : touchez le bouton Partager de Safari, puis « Sur l’écran d’accueil ». "
    + "Ouvrez ensuite La Tortue depuis l’écran d’accueil : vous pourrez y activer les notifications.";

  /* ---- Service worker ---------------------------------------------------- */

  const enregistrer = () => navigator.serviceWorker.register("/sw.js", { scope: "/" })
    .catch((erreur) => console.warn("Le service worker n’a pas pu être enregistré.", erreur));

  if (document.readyState === "complete") enregistrer();
  else window.addEventListener("load", enregistrer);

  /* ---- Abonnement aux notifications -------------------------------------- */

  const avecDelai = (promesse) => Promise.race([
    promesse,
    new Promise((_, rejeter) => setTimeout(() => rejeter(new Error("Délai dépassé")), DELAI_MS)),
  ]);

  const registration = () => avecDelai(navigator.serviceWorker.ready);
  const abonnement = async () => (await registration()).pushManager.getSubscription();

  async function envoyer(chemin, corps) {
    const reponse = await fetch(`${config.api}/${chemin}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
    });
    if (!reponse.ok) throw new Error(`Réponse ${reponse.status} du serveur de notifications`);
  }

  const noterSynchro = () => {
    try { localStorage.setItem(CLE_SYNCHRO, String(Date.now())); } catch (erreur) { /* navigation privée */ }
  };

  async function activer() {
    // La demande d'autorisation doit partir d'un geste du lecteur : ici, le clic sur le bouton.
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return;

    const reg = await registration();
    let abo = await reg.pushManager.getSubscription();
    if (!abo) {
      abo = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: config.cleVersOctets(config.cleVapid),
      });
    }
    try {
      await envoyer("abonner", { ...abo.toJSON(), canal: CANAL });
    } catch (erreur) {
      // Le serveur n'a pas enregistré l'abonnement : on n'en garde pas de trace côté navigateur.
      await abo.unsubscribe().catch(() => {});
      throw erreur;
    }
    noterSynchro();
  }

  async function desactiver() {
    const abo = await abonnement();
    if (!abo) return;
    const { endpoint } = abo;
    await abo.unsubscribe();
    await envoyer("desabonner", { endpoint }).catch(() => {});
  }

  // Une fois par jour, on rappelle au serveur que cet appareil est abonné (liste perdue, abonnement renouvelé).
  async function resynchroniser() {
    if (!pushPossible || Notification.permission !== "granted") return;
    let derniere = 0;
    try { derniere = Number(localStorage.getItem(CLE_SYNCHRO)) || 0; } catch (erreur) { /* navigation privée */ }
    if (Date.now() - derniere < UN_JOUR) return;
    const abo = await abonnement();
    if (!abo) return;
    await envoyer("abonner", { ...abo.toJSON(), canal: CANAL });
    noterSynchro();
  }

  async function etatNotifications() {
    if (surIphone && !installee()) return "aide-iphone";
    if (!pushPossible) return "indisponible";
    if (Notification.permission === "denied") return "bloque";
    try {
      const abo = await abonnement();
      return abo && Notification.permission === "granted" ? "actif" : "inactif";
    } catch (erreur) {
      return "inactif";
    }
  }

  /* ---- Boutons ------------------------------------------------------------ */

  let etat = "indisponible";
  let invitation = null; // l'événement « beforeinstallprompt » gardé pour plus tard
  const commandes = [];

  function creerCommande(type, racine, detaillee) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "pwa-bouton";
    bouton.hidden = true;

    const statut = document.createElement("p");
    statut.className = "pwa-statut";
    statut.setAttribute("role", "status");

    racine.hidden = true;
    racine.append(bouton, statut);

    const commande = { type, racine, bouton, statut, detaillee, message: "" };
    bouton.addEventListener("click", () => cliquer(commande));
    commandes.push(commande);
  }

  /* ---- Fenêtre « Quelle application installer ? » --------------------------- */

  // Un navigateur n'installe que l'application de la page où l'on se trouve : pour proposer
  // La Tortue ou Expression, on ouvre cette fenêtre, et « Expression » mène à sa propre page.
  const APPLIS = [
    { id: "tortue", nom: "La Tortue", detail: "Articles et critiques", icone: "/favicon/web-app-manifest-192x192.png" },
    { id: "expression", nom: "Expression", detail: "Journal de Sciences Po Aix", icone: "/expression/icones/icone-192.png" },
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
    const explication = document.createElement("p");
    explication.textContent = "Chacune a ses propres notifications.";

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

  function ouvrirChoix(commande) {
    if (!fenetreChoix) fenetreChoix = creerFenetreChoix();
    commandeOuvrante = commande;
    commande.message = "";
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
        await evenement.userChoice;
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

  function afficherNotifications(commande) {
    const { detaillee } = commande;
    switch (etat) {
      case "inactif":
        return regler(commande, "Activer les notifications");
      case "actif":
        return regler(commande, "Désactiver les notifications",
          detaillee ? "Les notifications sont activées sur cet appareil." : "");
      case "bloque":
        return regler(commande, "", detaillee
          ? "Les notifications sont bloquées pour ce site : autorisez-les dans les réglages de votre navigateur."
          : "");
      case "aide-iphone":
        // Dans le pied de page, le bouton « Installer » suffit ; la page Newsletter montre les deux.
        return detaillee ? regler(commande, "Activer les notifications") : regler(commande, "");
      default:
        return regler(commande, "", detaillee ? "Ce navigateur ne permet pas les notifications." : "");
    }
  }

  function afficherInstallation(commande) {
    // « onbeforeinstallprompt » existe dans tout navigateur capable d'installer, même quand
    // La Tortue est déjà installée : Expression reste alors proposée.
    const peutInstaller = invitation || surIphone || "onbeforeinstallprompt" in window;
    if (installee() || !peutInstaller) return regler(commande, "");
    commande.bouton.title = "Installer une application";
    commande.bouton.setAttribute("aria-haspopup", "dialog");
    return regler(commande, "Installer");
  }

  function afficher() {
    for (const commande of commandes) {
      if (commande.type === "notifications") afficherNotifications(commande);
      else afficherInstallation(commande);
    }
    // Une rangée sans aucun bouton ni message ne doit laisser aucun vide.
    for (const rangee of rangees) rangee.hidden = !rangee.querySelector(".pwa-commande:not([hidden])");
  }

  async function cliquer(commande) {
    if (commande.type === "installation") {
      ouvrirChoix(commande);
      return;
    }
    commande.bouton.disabled = true;
    commande.message = "";
    try {
      if (etat === "aide-iphone") {
        commande.message = AIDE_IPHONE;
      } else if (etat === "actif") {
        await desactiver();
      } else {
        await activer();
      }
      if (commande.type === "notifications" && etat !== "aide-iphone") etat = await etatNotifications();
    } catch (erreur) {
      console.warn("Notifications : échec.", erreur);
      commande.message = "Impossible de modifier les notifications pour le moment. Réessayez plus tard.";
      etat = await etatNotifications();
    } finally {
      commande.bouton.disabled = false;
      afficher();
    }
  }

  // Chaque rangée regroupe les deux boutons (notifications, installation) à un endroit de la page.
  const rangees = [];

  function creerRangee(parent, avant, classe) {
    const rangee = document.createElement("div");
    rangee.className = `pwa-rangee ${classe}`;
    rangee.hidden = true;
    parent.insertBefore(rangee, avant || null);
    for (const type of ["notifications", "installation"]) {
      const element = document.createElement("div");
      element.className = "pwa-commande";
      rangee.append(element);
      creerCommande(type, element, classe === "pwa-rangee--bloc");
    }
    rangees.push(rangee);
    return rangee;
  }

  function monter() {
    // Pied de page : sous « S'abonner », dans la liste de la colonne Newsletter, comme les autres liens.
    const liste = document.querySelector('.pied nav[aria-label="Newsletter"] ul');
    if (liste) {
      for (const type of ["installation", "notifications"]) {
        const element = document.createElement("li");
        element.className = "pwa-item";
        liste.append(element);
        creerCommande(type, element, false);
      }
    }
    // Bloc d'explication complet, sur la page Newsletter.
    const bloc = document.getElementById("notifications-pwa");
    if (bloc) {
      creerRangee(bloc, null, "pwa-rangee--bloc");
      bloc.hidden = false;
    }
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

  async function demarrer() {
    monter();
    etat = await etatNotifications();
    afficher();
    resynchroniser().catch(() => {});
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer);
  else demarrer();
})();
