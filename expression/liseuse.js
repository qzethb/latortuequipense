"use strict";

// Liseuse « flip book » sans dépendance. Les pages sont des images
// produites à partir du PDF par ajouter-numero.py.

const $ = (id) => document.getElementById(id);
const scene = $("scene");
const livre = $("livre");
const curseur = $("curseur");
const loupe = $("loupe");
const mouvementReduit = window.matchMedia("(prefers-reduced-motion: reduce)");

let numero = null;   // numéro affiché
let page = 1;        // page courante
let double = false;  // deux pages côte à côte ?
let largeur = 0;     // largeur d'une page à l'écran
let tour = null;     // page en train de tourner
let demande = 0;     // pour ignorer un chargement devenu inutile
const feuille = creerFeuille();
const images = new Map();

const source = (n) => `numeros/${numero.id}/page-${String(n).padStart(2, "0")}.webp`;
const existe = (n) => n >= 1 && n <= numero.pages;

// En double page, la couverture est seule à droite, puis 2-3, 4-5, etc.
// La « vue » k contient les pages 2k (gauche) et 2k+1 (droite).
const vue = (n) => Math.floor(n / 2);
const pagesVisibles = () =>
  double ? [2 * vue(page), 2 * vue(page) + 1].filter(existe) : [page];

// Charge une image une seule fois et la garde sous la main.
function charger(n) {
  if (!existe(n)) return Promise.resolve(null);
  const cle = source(n);
  if (!images.has(cle)) {
    const image = new Image();
    image.src = cle;
    images.set(cle, {
      image,
      prete: image.decode().then(() => image, () => { images.delete(cle); return null; }),
    });
  }
  return images.get(cle).prete;
}

function creerFace(n, classe) {
  const face = document.createElement("div");
  face.className = `face ${classe}`;
  const image = new Image();
  image.decoding = "sync"; // évite un éclair blanc quand la page se pose
  image.src = source(n);
  image.alt = `Page ${n} sur ${numero.pages}`;
  image.draggable = false;
  face.append(image);
  return face;
}

// Page immobile, à gauche (position 0) ou à droite (position 1).
function poser(n, position) {
  if (!existe(n)) return;
  const face = creerFace(n, `fixe ${position ? "droite" : "gauche"}`);
  face.style.left = `${position * largeur}px`;
  face.style.width = `${largeur}px`;
  face.style.boxShadow = tranche(n, double && !position ? -1 : 1);
  livre.append(face);
}

// Épaisseur du bloc de pages : plus il en reste d'un côté, plus la tranche
// est large.
function tranche(n, cote) {
  const restantes = cote > 0 ? numero.pages - n : n - 1;
  const couches = Math.ceil((restantes / numero.pages) * 5);
  const ombres = [];
  for (let i = 1; i <= couches; i++) {
    ombres.push(`${cote * (2 * i - 1)}px ${i}px 0 -0.5px #d9d5cc`);
    ombres.push(`${cote * 2 * i}px ${i}px 0 -0.5px #8f8b83`);
  }
  ombres.push("0 18px 40px rgb(0 0 0 / 0.55)", "0 3px 10px rgb(0 0 0 / 0.35)");
  return ombres.join(", ");
}

// Décalage qui recentre le livre quand la couverture ou le dos est seul.
function decalage(n) {
  if (!double) return 0;
  const k = vue(n);
  if (!existe(2 * k)) return -largeur / 2;
  if (!existe(2 * k + 1)) return largeur / 2;
  return 0;
}

const centrer = (x) => (livre.style.transform = `translateX(${x}px)`);

function dessiner() {
  livre.replaceChildren();
  if (double) {
    poser(2 * vue(page), 0);
    poser(2 * vue(page) + 1, 1);
  } else {
    poser(page, 0);
  }
  centrer(decalage(page));
}

function mesurer() {
  const l = scene.clientWidth;
  const h = scene.clientHeight - 16;
  // Double page seulement si elle reste plus lisible qu'une page seule.
  double = l > h && l >= 700;
  livre.classList.toggle("double", double);
  // Une petite marge laisse voir la tranche et l'ombre du livre.
  largeur = Math.floor(Math.min((l - 24) / (double ? 2 : 1), (h - 16) * numero.ratio));
  livre.style.width = `${largeur * (double ? 2 : 1)}px`;
  livre.style.height = `${Math.floor(largeur / numero.ratio)}px`;
}

function majCommandes() {
  const visibles = pagesVisibles();
  $("precedent").disabled = visibles[0] <= 1;
  $("suivant").disabled = visibles[visibles.length - 1] >= numero.pages;
  curseur.value = page;
  $("compteur").textContent = `${visibles.join("-")} / ${numero.pages}`;
  history.replaceState(null, "", `?n=${numero.id}#page=${page}`);
}

// Charge à l'avance les pages voisines.
function precharger() {
  for (let n = page - 3; n <= page + 4; n++) charger(n);
}

const borner = (n) => Math.min(Math.max(n, 1), numero.pages);
const changeDeVue = (a, b) => (double ? vue(a) !== vue(b) : a !== b);
const voisine = (sens) => borner(double ? Math.max(1, 2 * (vue(page) + sens)) : page + sens);
const anime = () => feuille && !mouvementReduit.matches;

// Les deux faces de la feuille qui va tourner.
function faces(depart, arrivee) {
  const avant = arrivee > depart;
  if (!double) return [avant ? depart : arrivee];
  const a = vue(depart);
  const b = vue(arrivee);
  return avant ? [2 * a + 1, 2 * b] : [2 * a, 2 * b + 1];
}

// Installe le décor et la feuille ; les images doivent être chargées.
function preparerTour(depart, arrivee, biais) {
  const avant = arrivee > depart;
  const recto = faces(depart, arrivee).map((n) => (existe(n) ? images.get(source(n))?.image : null));
  const hauteur = livre.offsetHeight;
  feuille.preparer({
    images: recto,
    largeur,
    hauteur,
    double,
    miroir: double && !avant,
  });
  tour = { depart, arrivee, avant, biais, t: 0, raf: 0 };

  // Dessous : ce qui ne bouge pas et ce que la feuille découvre.
  livre.replaceChildren();
  if (double) {
    const a = vue(depart);
    const b = vue(arrivee);
    poser(avant ? 2 * a : 2 * b, 0);
    poser(avant ? 2 * b + 1 : 2 * a + 1, 1);
  } else {
    poser(avant ? arrivee : depart, 0);
  }
  montrer(0);
}

// t : avancement du geste, de 0 (départ) à 1 (arrivée).
function montrer(t) {
  tour.t = t;
  const doux = t * t * (3 - 2 * t);
  centrer(decalage(tour.depart) + (decalage(tour.arrivee) - decalage(tour.depart)) * doux);
  const cadre = livre.getBoundingClientRect();
  const reliure = double ? cadre.left + largeur : cadre.left;
  // En page seule, revenir en arrière rejoue le mouvement à l'envers.
  const forme = !double && !tour.avant ? 1 - t : t;
  feuille.dessiner(forme, tour.biais, reliure, cadre.top);
}

function finirTour() {
  if (!tour) return;
  cancelAnimationFrame(tour.raf);
  tour = null;
  dessiner();
  feuille.effacer();
}

// Termine le mouvement, vers l'arrivée (but = 1) ou vers le départ (but = 0).
function glisser(but, duree, courbe) {
  const depuis = tour.t;
  let debut = null;
  const pas = (instant) => {
    debut ??= instant;
    const p = Math.min(1, (instant - debut) / duree);
    montrer(depuis + (but - depuis) * courbe(p));
    if (p < 1) tour.raf = requestAnimationFrame(pas);
    else finirTour();
  };
  tour.raf = requestAnimationFrame(pas);
}

const enDouceur = (p) => 0.5 - Math.cos(Math.PI * p) / 2;
const enFreinant = (p) => 1 - (1 - p) * (1 - p);

function valider(cible) {
  page = cible;
  majCommandes();
  precharger();
}

async function aller(n, avecAnimation = true) {
  const cible = borner(n);
  const ticket = ++demande;
  finirTour();
  const depart = page;
  valider(cible);
  if (!changeDeVue(depart, cible)) return;
  if (!avecAnimation || !anime()) return dessiner();

  Son.reveiller();
  await Promise.all(faces(depart, cible).map(charger));
  if (ticket !== demande) return;
  preparerTour(depart, cible, 0.16);
  Son.jouer();
  glisser(1, 850, enDouceur);
}

function avancer(sens) {
  const cible = voisine(sens);
  if (changeDeVue(page, cible)) aller(cible);
}

// Attraper une page et la tirer, à la souris ou au doigt. Un simple clic la
// tourne : moitié droite = suivant, gauche = précédent.
function brancherGestes() {
  let geste = null;

  const lacher = (annule) => {
    if (!geste) return;
    const { tire, vitesse } = geste;
    geste = null;
    scene.classList.remove("attrape");
    if (!tire || !tour) return;
    const finit = !annule && (vitesse > 0.35 || (tour.t > 0.35 && vitesse > -0.35));
    const reste = finit ? 1 - tour.t : tour.t;
    const duree = 220 + 480 * reste;
    if (finit) {
      valider(tour.arrivee);
      Son.jouer();
    }
    glisser(finit ? 1 : 0, duree, enFreinant);
  };

  scene.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary) return lacher(true); // deuxième doigt : zoom
    if (e.button !== 0 || (window.visualViewport?.scale ?? 1) > 1.05) return;
    Son.reveiller();
    geste = { x: e.clientX, y: e.clientY, tire: false, vitesse: 0, dernierX: e.clientX, heure: e.timeStamp };
  });

  scene.addEventListener("pointermove", (e) => {
    if (!geste || !e.isPrimary) return;
    const dx = e.clientX - geste.x;
    const dy = e.clientY - geste.y;
    if (!geste.tire) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
      const sens = dx < 0 ? 1 : -1;
      finirTour();
      const cible = voisine(sens);
      if (!changeDeVue(page, cible) || !anime()) return;
      // Pages pas encore chargées : on tourne sans suivre le doigt.
      if (!faces(page, cible).every((n) => !existe(n) || images.get(source(n))?.image.complete)) {
        geste = null;
        return aller(cible);
      }
      ++demande;
      const cadre = livre.getBoundingClientRect();
      // Le coin le plus proche du geste part en premier.
      const biais = (geste.y - cadre.top) / cadre.height > 0.5 ? 0.22 : -0.22;
      preparerTour(page, cible, biais);
      geste.tire = true;
      geste.sens = sens;
      scene.classList.add("attrape");
      scene.setPointerCapture(e.pointerId);
    }
    if (!tour) return;
    const instant = Math.max(1, e.timeStamp - geste.heure);
    geste.vitesse = (geste.sens * (geste.dernierX - e.clientX)) / instant; // px/ms
    geste.dernierX = e.clientX;
    geste.heure = e.timeStamp;
    const course = largeur * (double ? 1.7 : 1);
    montrer(Math.min(1, Math.max(0, (geste.sens * (geste.x - e.clientX)) / course)));
  });

  scene.addEventListener("pointerup", (e) => {
    if (!geste || !e.isPrimary) return;
    const clic = !geste.tire && Math.hypot(e.clientX - geste.x, e.clientY - geste.y) < 8;
    // Une pause avant de relâcher annule l'élan.
    if (e.timeStamp - geste.heure > 100) geste.vitesse = 0;
    lacher(false);
    if (clic && e.target.closest(".face")) {
      const cadre = scene.getBoundingClientRect();
      avancer(e.clientX > cadre.left + cadre.width / 2 ? 1 : -1);
    }
  });
  scene.addEventListener("pointercancel", () => lacher(true));
}

function remplirLoupe() {
  $("loupe-pages").replaceChildren(
    ...pagesVisibles().map((n) => creerFace(n, "").firstChild)
  );
  loupe.scrollTo(0, 0);
}

function ouvrirLoupe() {
  remplirLoupe();
  loupe.showModal();
  loupe.scrollTo(0, 0);
}

// Changer de page sans quitter la vue agrandie.
function feuilleter(sens) {
  const cible = voisine(sens);
  if (!changeDeVue(page, cible)) return;
  aller(cible, false);
  remplirLoupe();
  Son.jouer();
}

// Glissement du doigt sur la page agrandie. Si la page dépasse de l'écran, le
// doigt la fait d'abord défiler : on ne change de page qu'une fois au bord.
function brancherLoupe() {
  let depart = null;
  loupe.addEventListener("touchstart", (e) => {
    const doigt = e.touches[0];
    depart = e.touches.length === 1 && (window.visualViewport?.scale ?? 1) <= 1.05
      ? {
          x: doigt.clientX,
          y: doigt.clientY,
          bordGauche: loupe.scrollLeft <= 2,
          bordDroit: loupe.scrollLeft + loupe.clientWidth >= loupe.scrollWidth - 2,
        }
      : null;
  }, { passive: true });
  loupe.addEventListener("touchcancel", () => (depart = null));
  loupe.addEventListener("touchend", (e) => {
    if (!depart) return;
    const dx = e.changedTouches[0].clientX - depart.x;
    const dy = e.changedTouches[0].clientY - depart.y;
    const { bordGauche, bordDroit } = depart;
    depart = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    if (dx < 0 ? bordDroit : bordGauche) feuilleter(dx < 0 ? 1 : -1);
  });
  loupe.addEventListener("keydown", (e) => {
    // Page plus large que l'écran : les flèches servent à la faire défiler.
    if (loupe.scrollWidth > loupe.clientWidth + 2) return;
    if (e.key === "ArrowRight") feuilleter(1);
    else if (e.key === "ArrowLeft") feuilleter(-1);
  });
}

function brancherCommandes() {
  $("precedent").onclick = () => avancer(-1);
  $("suivant").onclick = () => avancer(1);
  curseur.oninput = () => aller(Number(curseur.value), false);
  $("zoom").onclick = ouvrirLoupe;
  $("fermer-loupe").onclick = () => loupe.close();
  // Toucher la page agrandie l'agrandit encore, en gardant le point visé.
  $("loupe-pages").onclick = (e) => {
    const image = e.target.closest("img");
    if (!image) return;
    const avant = image.getBoundingClientRect();
    const x = (e.clientX - avant.left) / avant.width;
    const y = (e.clientY - avant.top) / avant.height;
    image.classList.toggle("grand");
    const apres = image.getBoundingClientRect();
    loupe.scrollBy(apres.left + x * apres.width - e.clientX, apres.top + y * apres.height - e.clientY);
  };

  if (document.fullscreenEnabled) {
    const bouton = $("plein-ecran");
    bouton.hidden = false;
    bouton.onclick = () =>
      document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen();
    document.addEventListener("fullscreenchange", () => {
      bouton.textContent = document.fullscreenElement ? "Quitter" : "Plein écran";
    });
  }

  document.addEventListener("keydown", (e) => {
    if (loupe.open || $("numeros").open || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.matches("input")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown") avancer(1);
    else if (e.key === "ArrowLeft" || e.key === "PageUp") avancer(-1);
    else if (e.key === "Home") aller(1);
    else if (e.key === "End") aller(numero.pages);
    else return;
    e.preventDefault();
  });

  if (feuille) {
    document.body.append(feuille.toile);
    feuille.toile.addEventListener("webglcontextlost", () => location.reload());
  }
  brancherGestes();
  brancherLoupe();
  brancherEntete();

  const boutonSon = $("son");
  boutonSon.setAttribute("aria-pressed", Son.actif);
  boutonSon.onclick = () => {
    boutonSon.setAttribute("aria-pressed", Son.basculer());
    Son.jouer();
  };

  new ResizeObserver(() => {
    ++demande;
    finirTour();
    mesurer();
    dessiner();
    majCommandes();
  }).observe(scene);
}

// La galerie des numéros : une couverture par numéro, le plus récent d'abord.
function afficherNumeros(numeros) {
  $("liste-numeros").replaceChildren(...numeros.map((n) => {
    const lien = document.createElement("a");
    lien.href = `?n=${n.id}`;
    if (n === numero) lien.setAttribute("aria-current", "page");
    const couverture = new Image();
    couverture.src = `numeros/${n.id}/page-01.webp`;
    couverture.alt = "";
    couverture.loading = "lazy";
    lien.append(couverture, n.titre);
    const element = document.createElement("li");
    element.append(lien);
    return element;
  }));
}

function brancherEntete() {
  const titre = $("titre");
  const presentation = $("presentation");
  const deployer = (oui) => {
    titre.setAttribute("aria-expanded", oui);
    presentation.style.top = `${document.querySelector("header").offsetHeight}px`;
    presentation.hidden = !oui;
  };
  titre.onclick = () => deployer(presentation.hidden);
  // Un clic ailleurs ou la touche Échap referme le texte.
  document.addEventListener("pointerdown", (e) => {
    if (!presentation.contains(e.target) && !titre.contains(e.target)) deployer(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") deployer(false);
  });

  const galerie = $("numeros");
  $("ouvrir-numeros").onclick = () => galerie.showModal();
  $("fermer-numeros").onclick = () => galerie.close();
}

async function demarrer() {
  try {
    const reponse = await fetch("numeros.json", { cache: "no-cache" });
    if (!reponse.ok) throw new Error(reponse.status);
    const numeros = await reponse.json();

    const demande = new URLSearchParams(location.search).get("n");
    numero = numeros.find((n) => n.id === demande) || numeros[0];

    afficherNumeros(numeros);

    $("telecharger").href = `numeros/${numero.id}/${numero.pdf}`;
    curseur.max = numero.pages;
    const ancre = Number(/page=(\d+)/.exec(location.hash)?.[1] || 1);
    page = Math.min(Math.max(ancre, 1), numero.pages);

    $("message").remove();
    brancherCommandes(); // le ResizeObserver fait le premier affichage
    precharger();
  } catch (erreur) {
    console.error(erreur);
    $("message").textContent = "Impossible de charger le journal. Réessayez plus tard.";
  }
}

demarrer();
