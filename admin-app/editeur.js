// Éditeur de texte riche : barre d'outils, clic droit, images, tableaux, formules, notes de bas de page.
import { h, annoncer, modale } from "./outils.js";
import { compresser } from "./images.js";
import { nettoyer, nettoyerNoeud, appelNote, numeroNote, renumeroterNotes, extraireNotesWord, lienSur } from "./nettoyage.js";

const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const A_COMPLETER = "Référence à compléter.";
export { EXTENSIONS, A_COMPLETER };

export const normaliserLien = (valeur) => {
  const url = valeur.trim();
  if (!url) return "";
  if (/^(?:https?:|mailto:|#|\/|\.\.?\/)/i.test(url)) return url;
  if (/^[a-z0-9-]+\.html(?:#\S*)?$/i.test(url)) return url; // autre page du site
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url)) return `mailto:${url}`;
  return `https://${url}`;
};

/* profil : "article" | "critique" | "edito". surChangement est appelé à chaque modification. */
export function creerEditeur({ profil, surChangement, etiquette }) {
  const complet = profil !== "critique";
  const avecNotes = profil === "article";
  const images = []; // { id, fichier, url, alt, legende, largeur, hauteur }
  let compteur = 0;
  let selection = null;

  const zone = h("div", { class: "zone-texte", contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": etiquette, "data-vide": "Écrivez ou collez votre texte ici…" });
  const notes = h("div", { class: "zone-texte zone-texte--notes", contenteditable: "true", role: "textbox", "aria-label": "Notes de bas de page", "data-vide": "Les notes apparaîtront ici." });
  const listeImages = h("div", { class: "images" });
  const choixFichier = h("input", { type: "file", accept: Object.keys(EXTENSIONS).join(","), multiple: true, hidden: true });

  const change = () => { rafraichirImages(); surChangement(); };

  const suivreSelection = () => {
    const courante = window.getSelection();
    if (courante?.rangeCount && zone.contains(courante.anchorNode)) selection = courante.getRangeAt(0).cloneRange();
    else if (!zone.isConnected) document.removeEventListener("selectionchange", suivreSelection);
  };
  document.addEventListener("selectionchange", suivreSelection);

  const reprendre = () => {
    zone.focus({ preventScroll: true });
    if (selection && zone.contains(selection.startContainer)) {
      const courante = window.getSelection();
      courante.removeAllRanges();
      courante.addRange(selection);
    }
  };
  const placerCurseur = (element, toutSelectionner = false) => {
    const plage = document.createRange();
    plage.selectNodeContents(element);
    if (!toutSelectionner) plage.collapse(true);
    const courante = window.getSelection();
    (element.closest("[contenteditable='true']") || zone).focus({ preventScroll: true });
    courante.removeAllRanges();
    courante.addRange(plage);
  };
  const paragrapheVide = () => h("p", {}, h("br"));

  // Insère un bloc après le bloc courant, jamais au milieu d'un paragraphe.
  const insererBloc = (bloc) => {
    let suivant = null;
    let remplace = null;
    if (selection && zone.contains(selection.startContainer)) {
      let courant = selection.startContainer;
      if (courant === zone) suivant = zone.childNodes[selection.startOffset] || null;
      else {
        while (courant.parentNode !== zone) courant = courant.parentNode;
        if (courant.nodeName === "P" && !courant.textContent.trim() && !courant.querySelector("img")) remplace = courant;
        suivant = courant.nextSibling;
      }
    }
    remplace?.remove();
    zone.insertBefore(bloc, suivant);
    const apres = paragrapheVide();
    zone.insertBefore(apres, bloc.nextSibling);
    placerCurseur(apres);
    change();
  };

  const commande = (nom, valeur) => { reprendre(); document.execCommand(nom, false, valeur); change(); };
  const bloc = (balise) => {
    reprendre();
    const actuel = String(document.queryCommandValue("formatBlock")).toLowerCase().replace(/[<>]/g, "");
    document.execCommand("formatBlock", false, actuel === balise ? "p" : balise);
    change();
  };
  const lien = () => {
    reprendre();
    if (window.getSelection().isCollapsed) { annoncer("Sélectionnez d’abord le texte à transformer en lien.", "erreur"); return; }
    const adresse = normaliserLien(window.prompt("Adresse du lien (https://…)") || "");
    if (!adresse) return;
    if (!lienSur(adresse)) { annoncer("Cette adresse n’est pas valide (pas d’espaces).", "erreur"); return; }
    commande("createLink", adresse);
  };

  const demanderNombre = (question, defaut, max) => {
    const reponse = window.prompt(question, String(defaut));
    if (reponse === null) return null;
    const valeur = Number.parseInt(reponse, 10);
    return valeur >= 1 && valeur <= max ? valeur : defaut;
  };
  const tableauInsere = () => {
    const colonnes = demanderNombre("Nombre de colonnes (1 à 8) :", 3, 8);
    if (colonnes === null) return;
    const lignes = demanderNombre("Nombre de lignes de données (1 à 30) :", 3, 30);
    if (lignes === null) return;
    const rangee = (balise, texte) => h("tr", {}, Array.from({ length: colonnes }, (_, i) => h(balise, {}, texte(i))));
    insererBloc(h("div", { class: "tableau-defile" }, h("table", { class: "texte" },
      h("caption", {}, "Titre du tableau"),
      h("thead", {}, rangee("th", (i) => `Colonne ${i + 1}`)),
      h("tbody", {}, Array.from({ length: lignes }, () => rangee("td", () => "Valeur"))))));
  };
  const formule = (numerotee) => {
    const saisie = window.prompt("Expression LaTeX (sans les délimiteurs), par exemple x^2 + 1 :");
    if (saisie?.trim()) insererBloc(h("div", { class: numerotee ? "formule numerotee" : "formule" }, `\\[ ${saisie.trim()} \\]`));
  };
  const section = (id, titre) => {
    if (zone.querySelector(`#${id}`)) { annoncer(`La section « ${titre} » existe déjà.`, "erreur"); return; }
    const item = id === "sources" ? h("li", {}, "Ajoutez une référence.") : null;
    const suite = item ? h("ul", {}, item) : paragrapheVide();
    zone.append(h("h2", { id }, titre), suite);
    placerCurseur(item || suite, Boolean(item));
    change();
  };

  const listeNotes = () => notes.querySelector("ol") || notes.appendChild(h("ol"));
  const prochainNumero = () => 1 + Math.max(0,
    ...Array.from(zone.querySelectorAll("a.footnote-ref"), (a) => numeroNote(a.id, "fnref") || 0),
    ...Array.from(notes.querySelectorAll("li[id]"), (li) => numeroNote(li.id, "fn") || 0));
  const ajouterNote = () => {
    if (!selection || !zone.contains(selection.startContainer)) {
      annoncer("Placez d’abord le curseur à l’endroit de l’appel de note.", "erreur");
      return;
    }
    const numero = prochainNumero();
    const appel = appelNote(numero);
    appel.contentEditable = "false";
    const plage = selection.cloneRange();
    plage.collapse(false);
    plage.insertNode(appel);
    const item = h("li", { id: `fn${numero}` }, A_COMPLETER);
    listeNotes().append(item);
    renumeroterNotes(zone, notes, true);
    const texte = document.createRange();
    texte.selectNodeContents(item.firstChild);
    notes.focus();
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(texte);
    change();
  };

  /* ---------- Images ---------- */
  const imagesDans = (id) => zone.querySelectorAll(`img[data-envoi="${id}"]`);
  function rafraichirImages() {
    listeImages.querySelectorAll("[data-image]").forEach((ligne) => {
      ligne.querySelector(".images-etat").textContent = imagesDans(ligne.dataset.image).length
        ? "" : "Retirée du texte : ne sera pas envoyée.";
    });
  }
  const dessinerImages = () => {
    listeImages.replaceChildren(...images.map((image) => {
      const champ = (libelle, cle, max) => h("label", { class: "champ" }, h("span", {}, libelle),
        h("input", {
          type: "text", maxlength: max, value: image[cle],
          oninput: (e) => {
            image[cle] = e.target.value;
            imagesDans(image.id).forEach((img) => {
              img.alt = image.alt;
              const legende = img.closest("figure")?.querySelector("figcaption");
              if (legende) legende.textContent = image.legende;
            });
            change();
          },
        }));
      return h("div", { class: "images-ligne", "data-image": image.id },
        h("img", { src: image.url, alt: "" }),
        h("div", {},
          h("p", { class: "aide" }, `${image.fichier.name} · ${(image.fichier.size / 1024 / 1024).toFixed(1)} Mo `, h("strong", { class: "images-etat" })),
          champ("Description de l’image (obligatoire)", "alt", 500),
          champ("Légende (facultative)", "legende", 300),
          h("button", {
            type: "button", class: "bouton bouton--nu",
            onclick: () => {
              imagesDans(image.id).forEach((img) => (img.closest("figure") || img).remove());
              images.splice(images.indexOf(image), 1);
              dessinerImages();
              change();
            },
          }, "Retirer")));
    }));
    rafraichirImages();
  };
  const figureDe = (image) => h("figure", { contenteditable: "false" },
    h("img", { src: image.url, alt: image.alt, "data-envoi": image.id }), h("figcaption", {}, image.legende));
  const dimensions = (url) => new Promise((resoudre) => {
    const sonde = new Image();
    sonde.onload = () => resoudre([sonde.naturalWidth, sonde.naturalHeight]);
    sonde.onerror = () => resoudre([0, 0]);
    sonde.src = url;
  });
  choixFichier.addEventListener("change", async () => {
    const fichiers = Array.from(choixFichier.files);
    choixFichier.value = "";
    for (let fichier of fichiers) {
      if (!EXTENSIONS[fichier.type] || fichier.size > 10 * 1024 * 1024) {
        annoncer(`« ${fichier.name} » refusé : PNG, JPEG, GIF ou WebP de 10 Mo au plus.`, "erreur");
        continue;
      }
      fichier = await compresser(fichier);
      const url = URL.createObjectURL(fichier);
      const [largeur, hauteur] = await dimensions(url);
      compteur += 1;
      const image = { id: `img${Date.now()}-${compteur}`, fichier, url, alt: "", legende: "", largeur, hauteur };
      images.push(image);
      insererBloc(figureDe(image));
    }
    dessinerImages();
  });

  /* ---------- Plan, rechercher et remplacer ---------- */
  const plan = () => {
    const titres = Array.from(zone.querySelectorAll("h2, h3, h4"));
    const fermer = modale("Plan du texte", titres.length
      ? h("ul", { class: "plan" }, titres.map((t) => h("li", { class: `plan-${t.localName}` },
        h("button", { type: "button", class: "bouton bouton--nu", onclick: () => { fermer(); t.scrollIntoView({ block: "center" }); placerCurseur(t); } }, t.textContent))))
      : h("p", { class: "aide" }, "Aucun intertitre pour le moment."));
  };
  // Remplace dans le texte et les notes, sans toucher à la mise en forme.
  const remplacerPartout = (cherche, remplace) => {
    let total = 0;
    for (const racine of [zone, notes]) {
      const parcours = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT);
      for (let noeud = parcours.nextNode(); noeud; noeud = parcours.nextNode()) {
        const morceaux = noeud.nodeValue.split(cherche);
        if (morceaux.length < 2) continue;
        total += morceaux.length - 1;
        noeud.nodeValue = morceaux.join(remplace);
      }
    }
    return total;
  };
  const rechercher = () => {
    const cherche = h("input", { type: "text", "data-guillemets": "non" });
    const remplace = h("input", { type: "text", "data-guillemets": "non" });
    const resultat = h("p", { class: "aide", role: "status" });
    const compter = () => (cherche.value ? (zone.textContent + notes.textContent).split(cherche.value).length - 1 : 0);
    cherche.addEventListener("input", () => { resultat.textContent = `${compter()} occurrence(s)`; });
    modale("Rechercher et remplacer",
      h("form", { class: "formulaire", onsubmit: (e) => {
        e.preventDefault();
        if (!cherche.value) return;
        const total = remplacerPartout(cherche.value, remplace.value);
        resultat.textContent = `${total} remplacement(s). Majuscules et minuscules sont distinguées.`;
        change();
      } },
      h("label", { class: "champ" }, h("span", {}, "Rechercher"), cherche),
      h("label", { class: "champ" }, h("span", {}, "Remplacer par"), remplace),
      h("button", { type: "submit", class: "bouton bouton--fort" }, "Tout remplacer"), resultat));
  };

  /* ---------- Barre d'outils ---------- */
  const outils = [
    ["G", "Gras (Ctrl+B)", () => commande("bold")],
    ["I", "Italique (Ctrl+I)", () => commande("italic")],
    ["Intertitre", "Intertitre", () => bloc("h2")],
    ["Citation", "Citation", () => bloc("blockquote")],
    ["Liste", "Liste à puces", () => commande("insertUnorderedList")],
    ["1. Liste", "Liste numérotée", () => commande("insertOrderedList")],
    ["Lien", "Créer un lien (Ctrl+K)", lien],
    ["Délier", "Retirer le lien", () => commande("unlink")],
    ["x²", "Exposant", () => commande("superscript")],
    ["x₂", "Indice", () => commande("subscript")],
    ...(complet ? [
      ["Image", "Insérer une image", () => choixFichier.click()],
      ["Tableau", "Insérer un tableau", tableauInsere],
      ["Formule", "Formule LaTeX", () => formule(false)],
      ["Formule n°", "Formule numérotée", () => formule(true)],
    ] : []),
    ...(avecNotes ? [
      ["Note", "Ajouter une note de bas de page (Ctrl+Alt+F)", ajouterNote],
      ["Annexe", "Ajouter une annexe", () => section("annexe", "Annexe")],
      ["Sources", "Ajouter une bibliographie", () => section("sources", "Sources")],
    ] : []),
    ["Plan", "Plan du texte", plan],
    ["Chercher", "Rechercher et remplacer", rechercher],
    ["↶", "Annuler (Ctrl+Z)", () => commande("undo")],
    ["↷", "Rétablir (Ctrl+Y)", () => commande("redo")],
  ];
  const boutons = () => outils.map(([libelle, titre, action]) => h("button", {
    type: "button", title: titre, "aria-label": titre,
    onmousedown: (e) => e.preventDefault(), onclick: () => { fermerMenu(); action(); },
  }, libelle));
  const barre = h("div", { class: "barre-outils", role: "toolbar", "aria-label": "Mise en forme" }, boutons());

  /* ---------- Clic droit ---------- */
  const menu = h("div", { class: "menu-contextuel", role: "menu", hidden: true }, boutons());
  function fermerMenu() { menu.hidden = true; }
  zone.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    menu.hidden = false;
    const boite = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(e.clientX, innerWidth - boite.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(e.clientY, innerHeight - boite.height - 8))}px`;
  });
  zone.addEventListener("pointerdown", fermerMenu);
  menu.addEventListener("keydown", (e) => { if (e.key === "Escape") { fermerMenu(); reprendre(); } });

  zone.addEventListener("keydown", (e) => {
    if (e.key === "Escape") fermerMenu();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); lien(); }
    if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === "KeyF" && avecNotes) { e.preventDefault(); ajouterNote(); }
  });
  zone.addEventListener("input", change);
  notes.addEventListener("input", change);

  /* ---------- Collage ---------- */
  zone.addEventListener("paste", (e) => {
    const html = e.clipboardData?.getData("text/html");
    if (!html) return;
    e.preventDefault();
    const colle = new DOMParser().parseFromString(html, "text/html");
    const importees = avecNotes ? extraireNotesWord(colle) : null;
    const conteneur = document.createElement("div");
    colle.body.childNodes.forEach((n) => nettoyerNoeud(n, conteneur, profil));
    conteneur.querySelectorAll("p").forEach((p) => { if (!p.textContent.trim() && !p.querySelector("img")) p.remove(); });
    let resultat = conteneur.innerHTML;
    if (importees) {
      const base = prochainNumero();
      importees.forEach((item, i) => {
        item.id = `fn${base + i}`;
        listeNotes().append(item);
        resultat = resultat.replace(`\u0001${i}\u0001`, appelNote(base + i).outerHTML);
      });
    }
    document.execCommand("insertHTML", false, resultat);
    if (importees) {
      renumeroterNotes(zone, notes, true);
      annoncer(`${importees.length} note(s) importée(s) depuis Word.`, "succes");
    } else if (colle.body.querySelector("img[src^='file:'], img[src^='data:']")) {
      annoncer("Les images collées ne sont pas conservées : utilisez le bouton « Image ».", "erreur");
    }
    change();
  });

  const element = h("div", { class: "editeur" },
    barre, zone, choixFichier, menu,
    complet && h("details", { class: "bloc" }, h("summary", {}, "Images ajoutées"), listeImages),
    avecNotes && h("section", { class: "bloc" }, h("h3", {}, "Notes de bas de page"), notes));
  choixFichier.addEventListener("change", () => { const d = element.querySelector("details"); if (d) d.open = true; });

  return {
    element, zone, notes, images,
    contient: (noeud) => zone.contains(noeud),
    remplir(corps = "", notesHtml = "", imagesEnAttente = []) {
      zone.innerHTML = nettoyer(corps, profil).innerHTML;
      notes.innerHTML = avecNotes ? nettoyer(notesHtml, "article").innerHTML : "";
      images.length = 0;
      for (const image of imagesEnAttente) {
        const copie = { ...image, url: URL.createObjectURL(image.fichier) };
        images.push(copie);
        zone.querySelectorAll(`img[data-envoi="${copie.id}"]`).forEach((img) => {
          img.src = copie.url;
          if (img.closest("figure")) img.closest("figure").contentEditable = "false";
        });
      }
      renumeroterNotes(zone, notes, true);
      dessinerImages();
    },
    // HTML brut (pour le brouillon) et version propre (pour l'aperçu et la publication)
    brut: () => ({ corps: zone.innerHTML, notes: notes.innerHTML }),
    propre() {
      const corps = nettoyer(zone.innerHTML, profil);
      const notesPropres = nettoyer(notes.innerHTML, "article");
      const controle = renumeroterNotes(corps, notesPropres);
      return { corps, notes: notesPropres, controle };
    },
  };
}
