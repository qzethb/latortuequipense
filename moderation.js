// Modération des commentaires : connexion par clé, liste par statut, décisions.
// La clé décide de ce qu'on voit : la clé Expression ne montre que les commentaires d'Expression.
// Tout texte reçu est inséré avec textContent : jamais de HTML venant d'un lecteur.
(() => {
  "use strict";

  const API = "/api/commentaires";
  const CLE_STOCKEE = "tortue-moderation-cle";

  const $ = (selecteur) => document.querySelector(selecteur);
  const el = (balise, attributs = {}, ...enfants) => {
    const noeud = document.createElement(balise);
    for (const [nom, valeur] of Object.entries(attributs)) {
      if (valeur === false || valeur === null || valeur === undefined) continue;
      if (nom === "class") noeud.className = valeur;
      else if (nom.startsWith("on")) noeud.addEventListener(nom.slice(2), valeur);
      else noeud.setAttribute(nom, valeur === true ? "" : String(valeur));
    }
    noeud.append(...enfants.filter((e) => e !== null && e !== undefined && e !== false));
    return noeud;
  };

  // Mémoire de la clé : durable si on le demande, sinon le temps de l'onglet.
  const lireCle = () => {
    try { return localStorage.getItem(CLE_STOCKEE) || sessionStorage.getItem(CLE_STOCKEE) || ""; } catch (e) { return ""; }
  };
  const ecrireCle = (cle, durable) => {
    try {
      localStorage.removeItem(CLE_STOCKEE);
      sessionStorage.removeItem(CLE_STOCKEE);
      if (cle) (durable ? localStorage : sessionStorage).setItem(CLE_STOCKEE, cle);
    } catch (e) { /* stockage indisponible : la clé reste en mémoire */ }
  };

  let cle = lireCle();
  let statut = "attente";
  let occupe = false;

  async function appeler(chemin, { methode = "GET", corps } = {}) {
    const reponse = await fetch(`${API}/${chemin}`, {
      method: methode,
      cache: "no-store",
      headers: { Authorization: `Bearer ${cle}`, ...(corps ? { "Content-Type": "application/json" } : {}) },
      body: corps ? JSON.stringify(corps) : undefined,
    });
    if (reponse.status === 401) throw Object.assign(new Error("Clé de modération invalide."), { statut: 401 });
    if (!reponse.ok) {
      let detail = "";
      try { detail = (await reponse.json()).erreur || ""; } catch (e) { /* corps vide */ }
      throw new Error(detail || `Erreur ${reponse.status}`);
    }
    return reponse.json();
  }

  const FORME_PAGE = /^(?:(?:articles|critiques)\/[a-z0-9][a-z0-9-]{0,100}|expression\/[a-z0-9][a-z0-9-]{0,30})$/;
  const adressePage = (page) => {
    if (typeof page !== "string" || !FORME_PAGE.test(page)) return "#"; // jamais d'adresse inattendue dans un lien
    if (page.startsWith("expression/")) return `/expression/?n=${encodeURIComponent(page.slice("expression/".length))}`;
    return `/${page}.html`;
  };
  const libelleEspace = (espace) => (espace === "expression" ? "Expression" : "La Tortue");
  const date = (ms) => new Date(ms).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });

  function carte(c) {
    const bouton = (libelle, action, classe = "") => el("button", {
      type: "button",
      class: `bouton ${classe}`.trim(),
      onclick: () => decider(c, action),
    }, libelle);
    return el("li", { class: "commentaire-mod", "data-statut": c.statut },
      el("header", {},
        el("span", { class: `badge badge--${c.espace}` }, libelleEspace(c.espace)),
        el("span", { class: "auteur" }, c.pseudo),
        el("span", { class: "meta" }, date(c.cree)),
        el("a", { class: "page", href: adressePage(c.page), target: "_blank", rel: "noopener noreferrer" }, `Voir la page (${c.page})`)),
      el("p", { class: "texte" }, c.texte),
      el("div", { class: "actions" },
        c.statut !== "publie" && bouton("Publier", "publier", "bouton--fort"),
        c.statut !== "refuse" && bouton("Refuser", "refuser"),
        bouton("Supprimer", "supprimer", "bouton--danger")));
  }

  async function decider(c, action) {
    if (occupe) return;
    if (action === "supprimer" && !window.confirm("Supprimer définitivement ce commentaire ? Cette action est irréversible.")) return;
    occupe = true;
    try {
      await appeler("decision", { methode: "POST", corps: { id: c.id, action } });
      await charger();
    } catch (e) {
      erreurGlobale(e);
    } finally {
      occupe = false;
    }
  }

  function erreurGlobale(e) {
    if (e.statut === 401) { deconnecter(); const m = $("#erreur-connexion"); m.textContent = e.message; m.hidden = false; return; }
    $("#etat").textContent = e.message;
  }

  async function charger() {
    $("#etat").textContent = "Chargement…";
    const donnees = await appeler(`moderation?statut=${statut}`);
    $("#identite").textContent = donnees.role === "tortue"
      ? "Connecté : modération de La Tortue et d’Expression."
      : "Connecté : modération d’Expression uniquement.";
    for (const nom of ["attente", "publie", "refuse"]) {
      const compte = document.querySelector(`[data-compte="${nom}"]`);
      compte.textContent = `(${donnees.decompte[nom] ?? 0})`;
    }
    const liste = $("#liste");
    liste.replaceChildren(...donnees.commentaires.map(carte));
    const vide = { attente: "Aucun commentaire à modérer.", publie: "Aucun commentaire publié.", refuse: "Aucun commentaire refusé." };
    $("#etat").textContent = donnees.commentaires.length ? "" : vide[statut];
  }

  function afficherEspace() {
    $("#connexion-moderation").hidden = true;
    $("#espace-moderation").hidden = false;
  }

  function deconnecter() {
    cle = "";
    ecrireCle("", false);
    $("#espace-moderation").hidden = true;
    $("#connexion-moderation").hidden = false;
    $("#cle").value = "";
    $("#liste").replaceChildren();
  }

  $("#connexion-moderation").addEventListener("submit", async (evenement) => {
    evenement.preventDefault();
    const message = $("#erreur-connexion");
    message.hidden = true;
    cle = $("#cle").value.trim();
    try {
      await appeler("role");
      ecrireCle(cle, $("#memoriser").checked);
      $("#cle").value = "";
      afficherEspace();
      await charger();
    } catch (e) {
      cle = "";
      message.textContent = e.statut === 401 ? "Clé de modération invalide." : e.message;
      message.hidden = false;
    }
  });

  for (const bouton of document.querySelectorAll("#onglets button")) {
    bouton.addEventListener("click", async () => {
      statut = bouton.dataset.statut;
      for (const autre of document.querySelectorAll("#onglets button")) autre.setAttribute("aria-pressed", String(autre === bouton));
      try { await charger(); } catch (e) { erreurGlobale(e); }
    });
  }
  $("#actualiser").addEventListener("click", () => charger().catch(erreurGlobale));
  $("#deconnexion").addEventListener("click", deconnecter);

  if (cle) {
    afficherEspace();
    charger().catch(erreurGlobale);
  }
})();
