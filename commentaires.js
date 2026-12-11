// Commentaires : liste des commentaires publiés et formulaire, sous un article, une critique
// ou dans la fenêtre « Commentaires » d'Expression.
// Les commentaires sont relus avant publication (voir commentaires/worker.js).
// Tout le texte reçu est inséré avec textContent : jamais de HTML venant d'un lecteur.
(() => {
  "use strict";

  const API = "/api/commentaires";
  const TEXTE_MAX = 1500;
  const PSEUDO_MAX = 40;

  const el = (balise, attributs = {}, ...enfants) => {
    const noeud = document.createElement(balise);
    for (const [nom, valeur] of Object.entries(attributs)) {
      if (valeur === false || valeur === null || valeur === undefined) continue;
      if (nom === "class") noeud.className = valeur;
      else noeud.setAttribute(nom, valeur === true ? "" : String(valeur));
    }
    noeud.append(...enfants.filter((e) => e !== null && e !== undefined && e !== false));
    return noeud;
  };

  const formatDate = (ms) => new Date(ms).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

  async function charger(page) {
    const reponse = await fetch(`${API}/liste?page=${encodeURIComponent(page)}`, { headers: { Accept: "application/json" } });
    if (!reponse.ok) throw new Error("Les commentaires ne peuvent pas être chargés pour le moment.");
    return (await reponse.json()).commentaires || [];
  }

  function dessinerListe(liste, commentaires) {
    liste.replaceChildren();
    if (!commentaires.length) {
      liste.append(el("li", { class: "commentaires-vide" }, "Aucun commentaire pour l’instant. Soyez le premier à réagir."));
      return;
    }
    for (const c of commentaires) {
      liste.append(el("li", { class: "commentaire" },
        el("p", { class: "commentaire-entete" },
          el("strong", {}, c.pseudo),
          el("time", { datetime: new Date(c.cree).toISOString() }, formatDate(c.cree))),
        el("p", { class: "commentaire-texte" }, c.texte)));
    }
  }

  // Monte la zone de commentaires dans `parent` pour la page `page` (« articles/le-hussard », « expression/2026-12 »).
  function monter(parent, page, { titre = "Commentaires" } = {}) {
    const id = `commentaires-${Math.random().toString(36).slice(2, 8)}`;
    const liste = el("ul", { class: "commentaires-liste", "aria-live": "polite" }, el("li", { class: "commentaires-vide" }, "Chargement…"));

    const pseudo = el("input", { id: `${id}-pseudo`, name: "pseudo", type: "text", maxlength: PSEUDO_MAX, required: true, autocomplete: "nickname", "data-guillemets": "non" });
    const texte = el("textarea", { id: `${id}-texte`, name: "texte", rows: 5, maxlength: TEXTE_MAX, required: true });
    // Champ piège : invisible pour un lecteur, rempli par les robots.
    const piege = el("input", { id: `${id}-site`, name: "site", type: "text", tabindex: -1, autocomplete: "off", "aria-hidden": "true" });
    const compteur = el("span", { class: "commentaires-compteur" }, `0 / ${TEXTE_MAX}`);
    const statut = el("p", { class: "commentaires-statut", role: "status" });
    const envoyer = el("button", { type: "submit", class: "commentaires-envoyer" }, "Envoyer");

    let ouvert = Date.now();

    const formulaire = el("form", { class: "commentaires-formulaire", novalidate: true },
      el("h3", {}, "Laisser un commentaire"),
      el("p", { class: "commentaires-aide" },
        "Votre commentaire sera publié après relecture. Votre pseudo et votre texte seront visibles par tous ; aucune adresse e-mail n’est demandée. ",
        el("a", { href: "/confidentialite.html#commentaires" }, "En savoir plus")),
      el("div", { class: "commentaires-champ" }, el("label", { for: pseudo.id }, "Pseudo"), pseudo),
      el("div", { class: "commentaires-champ" }, el("label", { for: texte.id }, "Commentaire"), texte, compteur),
      el("div", { class: "commentaires-piege", "aria-hidden": "true" }, el("label", { for: piege.id }, "Ne pas remplir"), piege),
      el("div", { class: "commentaires-actions" }, envoyer, statut));

    texte.addEventListener("input", () => { compteur.textContent = `${texte.value.length} / ${TEXTE_MAX}`; });

    formulaire.addEventListener("submit", async (evenement) => {
      evenement.preventDefault();
      statut.dataset.etat = "";
      if (pseudo.value.trim().length < 2) { statut.textContent = "Indiquez un pseudo d’au moins 2 caractères."; statut.dataset.etat = "erreur"; pseudo.focus(); return; }
      if (texte.value.trim().length < 2) { statut.textContent = "Écrivez votre commentaire."; statut.dataset.etat = "erreur"; texte.focus(); return; }
      envoyer.disabled = true;
      statut.textContent = "Envoi…";
      try {
        const reponse = await fetch(`${API}/ajouter`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ page, pseudo: pseudo.value, texte: texte.value, site: piege.value, ouvert }),
        });
        let donnees = {};
        try { donnees = await reponse.json(); } catch (e) { /* réponse vide */ }
        if (!reponse.ok) throw new Error(donnees.erreur || "L’envoi a échoué. Réessayez plus tard.");
        texte.value = "";
        compteur.textContent = `0 / ${TEXTE_MAX}`;
        ouvert = Date.now();
        statut.textContent = "Merci ! Votre commentaire sera publié après relecture.";
        statut.dataset.etat = "ok";
      } catch (erreur) {
        statut.textContent = erreur.message;
        statut.dataset.etat = "erreur";
      } finally {
        envoyer.disabled = false;
      }
    });

    const zone = el("section", { class: "commentaires", "aria-labelledby": `${id}-titre` },
      el("h2", { id: `${id}-titre` }, titre), liste, formulaire);
    parent.append(zone);

    const actualiser = () => charger(page)
      .then((commentaires) => dessinerListe(liste, commentaires))
      .catch((erreur) => liste.replaceChildren(el("li", { class: "commentaires-vide" }, erreur.message)));

    // On ne charge la liste que lorsqu'elle est sur le point d'être vue.
    if ("IntersectionObserver" in window) {
      const observateur = new IntersectionObserver((entrees) => {
        if (entrees.some((entree) => entree.isIntersecting)) { observateur.disconnect(); actualiser(); }
      }, { rootMargin: "300px" });
      observateur.observe(zone);
    } else {
      actualiser();
    }
    return { zone, actualiser };
  }

  window.Commentaires = { monter };

  // Articles et critiques : montage automatique sous le texte.
  const correspondance = location.pathname.match(/^\/(articles|critiques)\/([a-z0-9-]+)(?:\.html)?\/?$/);
  if (correspondance) {
    const demarrer = () => {
      const texte = document.querySelector("main article") || document.querySelector("article");
      if (!texte) return;
      const conteneur = el("div", { class: "commentaires-conteneur" });
      texte.after(conteneur);
      monter(conteneur, `${correspondance[1]}/${correspondance[2]}`);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer);
    else demarrer();
  }
})();
