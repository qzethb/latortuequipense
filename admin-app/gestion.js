// Tableau de bord, listes des contenus, calendrier et corbeille.
import { CONFIG, h, annoncer, modale, aujourdhui, dateFr, sansAccents, slugifier, tableau } from "./outils.js";
import { DOSSIERS, chargerContenus, commiter, historique, detailCommit, lireFichier, arborescence, dernieresGenerations, jeton } from "./github.js";
import { tousLesBrouillons, supprimerBrouillon } from "./brouillons.js";

const LIBELLES = { article: "Article", critique: "Critique", vulgarisation: "Vulgarisation", edito: "Édito" };

export const connexionRequise = () => h("div", { class: "bloc" },
  h("p", {}, "Connectez-vous avec votre jeton GitHub pour accéder à cette page."),
  h("a", { class: "bouton bouton--fort", href: "#/reglages" }, "Se connecter"));

const adresse = (c) => `#/${c.type}/${c.slug}`;
const badge = (c) => h("span", { class: `badge badge--${c.etat}` }, c.etat === "avenir" ? "À venir" : "En ligne");

async function publierMaintenant(contenu) {
  if (!window.confirm(`Publier « ${contenu.donnees.titre} » maintenant ? Sa date devient celle d’aujourd’hui.`)) return false;
  const cible = `${DOSSIERS[contenu.type].publie}/${contenu.slug}.json`;
  const donnees = { ...contenu.donnees, date: aujourdhui() };
  if (contenu.type !== "critique") donnees.publie_le = new Date().toISOString();
  await commiter(`Publication : ${contenu.type} ${contenu.slug}`, [
    { chemin: cible, texte: `${JSON.stringify(donnees, null, 2)}\n` },
    { chemin: contenu.chemin, supprimer: true },
  ], { [cible]: null, [contenu.chemin]: contenu.sha });
  return true;
}

async function supprimer(contenu) {
  if (!window.confirm(`Mettre « ${contenu.donnees.titre} » à la corbeille ? La page sera retirée du site.`)) return false;
  await commiter(`Corbeille : ${contenu.type} ${contenu.slug}`,
    [{ chemin: contenu.chemin, supprimer: true }], { [contenu.chemin]: contenu.sha });
  return true;
}

// Textes prêts à copier pour la newsletter et Instagram.
function partager(contenu) {
  const d = contenu.donnees;
  const lien = `${CONFIG.site}/${contenu.type}s/${contenu.slug}.html`;
  const nom = contenu.type === "critique" && d.auteur ? `${d.titre} — ${d.auteur}` : d.titre;
  const resume = d.description || d.soustitre || "";
  const motsDiese = [...(d.tags || []), ...(d.disciplines || [])]
    .map((t) => `#${slugifier(t).split("-").map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join("")}`);
  const textes = [
    ["Newsletter", `Objet : ${nom}\n\nBonjour,\n\n${contenu.type === "article" ? "Un nouvel article" : contenu.type === "vulgarisation" ? "Une nouvelle vulgarisation scientifique" : "Une nouvelle critique"} est en ligne sur La Tortue : « ${nom} ».\n\n${resume}\n\nÀ lire ici : ${lien}\n\nBonne lecture,\nLa Tortue`],
    ["Instagram", `${nom}\n\n${resume}\n\nÀ lire sur latortuequipense.fr (lien en bio).\n\n${[...new Set(["#LaTortue", ...motsDiese])].join(" ")}`],
    ["Lien", lien],
  ];
  modale("Partager", textes.map(([libelle, texte]) => {
    const zone = h("textarea", { rows: libelle === "Lien" ? 2 : 9, value: texte, "data-guillemets": "non", "aria-label": libelle });
    return h("section", { class: "formulaire" }, h("h3", {}, libelle), zone,
      h("button", { type: "button", class: "bouton", onclick: async () => {
        try { await navigator.clipboard.writeText(zone.value); annoncer("Copié.", "succes"); } catch { zone.select(); annoncer("Copiez le texte sélectionné (Ctrl+C).", "erreur"); }
      } }, "Copier"));
  }));
}

/* ---------- Liste des articles ou des critiques ---------- */
export async function ecranListe(racine, type) {
  const titre = { article: "Articles", critique: "Critiques", vulgarisation: "Vulgarisation scientifique" }[type];
  const recherche = h("input", { type: "search", placeholder: "Rechercher (titre, texte, tag…)", "aria-label": "Rechercher" });
  const filtre = h("select", { "aria-label": "Filtrer par état" },
    [["", "Tous"], ["publie", "En ligne"], ["avenir", "À venir"]].map(([v, l]) => h("option", { value: v }, l)));
  const tri = h("select", { "aria-label": "Trier" },
    [["date", "Plus récents"], ["ancien", "Plus anciens"], ["titre", "Par titre"]].map(([v, l]) => h("option", { value: v }, l)));
  const zone = h("div", {}, h("p", { class: "aide" }, "Chargement…"));
  racine.replaceChildren(
    h("div", { class: "barre-action" }, h("h1", {}, titre),
      h("a", { class: "bouton bouton--fort", href: `#/${type}/nouveau` }, { article: "Nouvel article", critique: "Nouvelle critique", vulgarisation: "Nouvelle vulgarisation" }[type])),
    h("div", { class: "filtres" }, recherche, filtre, tri), zone);
  if (!jeton()) { zone.replaceChildren(connexionRequise()); return; }

  let contenus = [];
  const action = async (fonction, contenu) => {
    try {
      if (await fonction(contenu)) {
        annoncer("Fait. Le site sera à jour dans une à deux minutes.", "succes");
        await recharger();
      }
    } catch (erreur) { annoncer(erreur.message, "erreur"); }
  };
  const dessiner = () => {
    const termes = sansAccents(recherche.value.trim());
    const visibles = contenus
      .filter((c) => (!filtre.value || c.etat === filtre.value) && (!termes || sansAccents(JSON.stringify(c.donnees)).includes(termes)))
      .sort((a, b) => tri.value === "titre" ? String(a.donnees.titre).localeCompare(String(b.donnees.titre), "fr")
        : (tri.value === "ancien" ? 1 : -1) * String(a.donnees.date).localeCompare(String(b.donnees.date)));
    zone.replaceChildren(tableau(["Titre", "Date", "État", "Actions"], visibles.map((c) => [
      h("a", { href: adresse(c) }, c.donnees.titre || c.slug),
      dateFr(c.donnees.date), badge(c),
      h("div", { class: "actions" },
        h("a", { class: "bouton", href: adresse(c) }, "Modifier"),
        h("a", { class: "bouton", href: `#/${type}/copie/${c.slug}` }, "Dupliquer"),
        h("button", { type: "button", class: "bouton", onclick: () => partager(c) }, "Partager"),
        c.etat === "avenir"
          ? h("button", { type: "button", class: "bouton", onclick: () => action(publierMaintenant, c) }, "Publier maintenant")
          : h("a", { class: "bouton", href: `${type}s/${c.slug}.html`, target: "_blank", rel: "noopener" }, "Voir"),
        h("button", { type: "button", class: "bouton bouton--danger", onclick: () => action(supprimer, c) }, "Supprimer")),
    ]), "Aucun contenu ne correspond."));
  };
  const recharger = async () => {
    contenus = (await chargerContenus()).filter((c) => c.type === type);
    dessiner();
  };
  for (const controle of [recherche, filtre, tri]) controle.addEventListener("input", dessiner);
  await recharger();
}

/* ---------- Tableau de bord ---------- */
export async function ecranAccueil(racine) {
  const brouillons = h("div", {});
  const prochains = h("div", {}, h("p", { class: "aide" }, "Chargement…"));
  const recents = h("div", {});
  const generations = h("div", {});
  const resume = h("div", { class: "chiffres" });
  racine.replaceChildren(
    h("div", { class: "barre-action" }, h("h1", {}, "Tableau de bord"),
      h("a", { class: "bouton bouton--fort", href: "#/article/nouveau" }, "Nouvel article"),
      h("a", { class: "bouton", href: "#/critique/nouveau" }, "Nouvelle critique")),
    resume,
    h("div", { class: "grille" },
      h("section", { class: "bloc" }, h("h2", {}, "Brouillons sur cet appareil"), brouillons),
      h("section", { class: "bloc" }, h("h2", {}, "Prochaines publications"), prochains),
      h("section", { class: "bloc" }, h("h2", {}, "Derniers contenus"), recents),
      h("section", { class: "bloc" }, h("h2", {}, "Mises en ligne"), generations)));

  const dessinerBrouillons = async () => {
    const tous = await tousLesBrouillons();
    brouillons.replaceChildren(tableau(["Titre", "Type", "Modifié", ""], tous.map((b) => [
      h("a", { href: b.type === "edito" ? "#/edito" : `#/${b.type}/brouillon/${encodeURIComponent(b.cle)}` }, b.titre),
      LIBELLES[b.type], new Date(b.maj).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }),
      h("button", {
        type: "button", class: "bouton bouton--nu",
        onclick: async () => {
          if (!window.confirm(`Supprimer le brouillon « ${b.titre} » ?`)) return;
          await supprimerBrouillon(b.cle);
          dessinerBrouillons();
        },
      }, "Supprimer"),
    ]), "Aucun brouillon."));
  };
  await dessinerBrouillons();

  if (!jeton()) { prochains.replaceChildren(connexionRequise()); return; }
  const contenus = await chargerContenus();
  const compte = (type, etat) => contenus.filter((c) => c.type === type && c.etat === etat).length;
  resume.replaceChildren(...[
    ["Articles en ligne", compte("article", "publie")], ["Articles à venir", compte("article", "avenir")],
    ["Critiques en ligne", compte("critique", "publie")], ["Critiques à venir", compte("critique", "avenir")],
    ["Vulgarisations en ligne", compte("vulgarisation", "publie")], ["Vulgarisations à venir", compte("vulgarisation", "avenir")],
  ].map(([libelle, valeur]) => h("div", {}, h("strong", {}, String(valeur)), h("span", {}, libelle))));

  const lignes = (selection) => selection.map((c) => [h("a", { href: adresse(c) }, c.donnees.titre), LIBELLES[c.type], dateFr(c.donnees.date)]);
  prochains.replaceChildren(tableau(["Titre", "Type", "Date"],
    lignes(contenus.filter((c) => c.etat === "avenir").sort((a, b) => a.donnees.date.localeCompare(b.donnees.date)).slice(0, 5)),
    "Rien de programmé."));
  recents.replaceChildren(tableau(["Titre", "Type", "Date"], lignes(contenus.filter((c) => c.etat === "publie").slice(0, 5)), "Rien en ligne."));

  try {
    const { workflow_runs: executions } = await dernieresGenerations();
    const etats = { success: "Réussie", failure: "En échec", cancelled: "Annulée", skipped: "Ignorée" };
    generations.replaceChildren(tableau(["Tâche", "Quand", "Résultat"], executions.map((e) => [
      h("a", { href: e.html_url, target: "_blank", rel: "noopener" }, e.name),
      new Date(e.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }),
      h("span", { class: `badge badge--${e.conclusion || "cours"}` }, e.status === "completed" ? etats[e.conclusion] || e.conclusion : "En cours"),
    ])));
  } catch {
    generations.replaceChildren(h("p", { class: "aide" }, "Pour voir l’état des mises en ligne, ajoutez la permission « Actions : Read » au jeton."));
  }
}

/* ---------- Calendrier ---------- */
export async function ecranCalendrier(racine) {
  const grille = h("div", { class: "calendrier" });
  const titre = h("h2", {});
  let mois = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let contenus = [];
  const dessiner = () => {
    titre.textContent = mois.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    const decalage = (mois.getDay() + 6) % 7;
    const jours = new Date(mois.getFullYear(), mois.getMonth() + 1, 0).getDate();
    const cellules = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."].map((j) => h("div", { class: "calendrier-jour" }, j));
    for (let i = 0; i < decalage; i += 1) cellules.push(h("div", { class: "calendrier-vide" }));
    for (let jour = 1; jour <= jours; jour += 1) {
      const iso = `${mois.getFullYear()}-${String(mois.getMonth() + 1).padStart(2, "0")}-${String(jour).padStart(2, "0")}`;
      cellules.push(h("div", { class: iso === aujourdhui() ? "calendrier-case aujourdhui" : "calendrier-case" },
        h("span", {}, String(jour)),
        contenus.filter((c) => c.donnees.date === iso).map((c) => h("a", { class: `badge badge--${c.etat}`, href: adresse(c), title: LIBELLES[c.type] }, c.donnees.titre))));
    }
    grille.replaceChildren(...cellules);
  };
  const deplacer = (pas) => { mois = new Date(mois.getFullYear(), mois.getMonth() + pas, 1); dessiner(); };
  racine.replaceChildren(
    h("div", { class: "barre-action" }, h("h1", {}, "Calendrier"),
      h("button", { type: "button", class: "bouton", onclick: () => deplacer(-1) }, "← Mois précédent"), titre,
      h("button", { type: "button", class: "bouton", onclick: () => deplacer(1) }, "Mois suivant →")),
    jeton() ? h("div", { class: "defile" }, grille) : connexionRequise());
  if (!jeton()) return;
  dessiner();
  contenus = await chargerContenus();
  dessiner();
}

/* ---------- Corbeille : s'appuie sur l'historique du dépôt ---------- */
export async function ecranCorbeille(racine) {
  const zone = h("div", {}, h("p", { class: "aide" }, "Recherche des suppressions…"));
  racine.replaceChildren(h("div", { class: "barre-action" }, h("h1", {}, "Corbeille")), zone);
  if (!jeton()) { zone.replaceChildren(connexionRequise()); return; }

  const commits = (await historique("", 100)).filter((c) => /^(Corbeille|Suppression de (l’article|la critique|la vulgarisation)) /.test(c.commit.message));
  const presents = await arborescence();
  const supprimes = new Map(); // « type/slug » -> suppression la plus récente
  for (const commit of commits.slice(0, 30)) {
    const detail = await detailCommit(commit.sha);
    for (const fichier of detail.files || []) {
      const resultat = /^(articles|critiques|vulgarisations)-data(-avenir)?\/([a-z0-9-]+)\.json$/.exec(fichier.filename);
      if (!resultat || fichier.status !== "removed") continue;
      const type = { articles: "article", critiques: "critique", vulgarisations: "vulgarisation" }[resultat[1]];
      const identifiant = `${type}/${resultat[3]}`;
      const existe = Object.values(DOSSIERS[type]).some((d) => presents.has(`${d}/${resultat[3]}.json`));
      if (!existe && !supprimes.has(identifiant)) {
        supprimes.set(identifiant, { type, slug: resultat[3], chemin: fichier.filename, parent: detail.parents[0].sha, date: commit.commit.author.date });
      }
    }
  }

  const restaurer = async (element, bouton) => {
    bouton.disabled = true;
    try {
      const fichier = await lireFichier(element.chemin, element.parent);
      const changements = [{ chemin: element.chemin, texte: fichier.texte }];
      // Les images effacées avec le contenu sont reprises si possible.
      const image = JSON.parse(fichier.texte).image;
      if (image && !presents.has(image)) {
        annoncer("La couverture avait été effacée : ajoutez-la de nouveau avant la prochaine mise en ligne.", "erreur");
        return;
      }
      await commiter(`Restauration : ${element.type} ${element.slug}`, changements, { [element.chemin]: null });
      annoncer("Contenu restauré.", "succes");
      bouton.closest("tr").remove();
    } catch (erreur) {
      annoncer(erreur.message, "erreur");
    } finally {
      bouton.disabled = false;
    }
  };
  zone.replaceChildren(tableau(["Contenu", "Type", "Supprimé le", ""], [...supprimes.values()].map((e) => [
    e.slug, LIBELLES[e.type], dateFr(e.date),
    h("button", { type: "button", class: "bouton", onclick: (ev) => restaurer(e, ev.currentTarget) }, "Restaurer"),
  ]), "La corbeille est vide."));
}
