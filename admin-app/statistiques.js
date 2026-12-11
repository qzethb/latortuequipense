// Fréquentation (GoatCounter) et présence dans Google (Search Console).
import { CONFIG, h, annoncer, lireLocal, nombre, tableau, histogramme, dateFr } from "./outils.js";

export const CLE_GOAT = "tortue-goatcounter-jeton";
export const CLE_GOOGLE = "tortue-google-client";
const PERIODES = [["7", "7 jours"], ["30", "30 jours"], ["90", "3 mois"], ["365", "12 mois"]];

const choixPeriode = (surChange) => h("select", { "aria-label": "Période", onchange: surChange },
  PERIODES.map(([v, l]) => h("option", { value: v, selected: v === "30" }, l)));
const jourIso = (decalage) => new Date(Date.now() - decalage * 86400000).toISOString().slice(0, 10);
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- GoatCounter ---------- */
async function goat(chemin, parametres) {
  const reponse = await fetch(`${CONFIG.goatcounter}/api/v0/${chemin}?${new URLSearchParams(parametres)}`, {
    headers: { Authorization: `Bearer ${lireLocal(CLE_GOAT)}`, "Content-Type": "application/json" },
  });
  if (reponse.status === 401 || reponse.status === 403) throw new Error("Clé GoatCounter refusée : vérifiez-la dans les réglages.");
  if (!reponse.ok) {
    // Le message de GoatCounter dit ce qui bloque : on l'affiche avec la requête concernée.
    const detail = (await reponse.text().catch(() => "")).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    throw new Error(`GoatCounter a répondu ${reponse.status} sur « ${chemin} »${detail ? ` : ${detail}` : "."}`);
  }
  return reponse.json();
}

export function ecranStatistiques(racine) {
  const zone = h("div", {});
  const periode = choixPeriode(() => charger());
  racine.replaceChildren(
    h("div", { class: "barre-action" }, h("h1", {}, "Fréquentation"), periode,
      h("a", { class: "bouton", href: CONFIG.goatcounter, target: "_blank", rel: "noopener" }, "Ouvrir GoatCounter")),
    zone);

  if (!lireLocal(CLE_GOAT)) {
    zone.replaceChildren(h("div", { class: "bloc" },
      h("h2", {}, "Connecter GoatCounter"),
      h("ol", {},
        h("li", {}, "Sur GoatCounter, ouvrez le menu à votre nom (en haut), puis « API »."),
        h("li", {}, "Créez une clé avec seulement le droit de lire les statistiques."),
        h("li", {}, "Collez-la dans la page Réglages de cette administration.")),
      h("a", { class: "bouton bouton--fort", href: "#/reglages" }, "Aller aux réglages")));
    return;
  }

  let demande = 0;
  async function charger() {
    const numero = ++demande;
    const jours = Number(periode.value);
    const debut = jourIso(jours - 1);
    const p = { start: `${debut}T00:00:00Z`, end: new Date().toISOString().slice(0, 19) + "Z" };
    zone.replaceChildren(h("p", { class: "aide" }, "Chargement…"));
    try {
      // Une requête à la fois : GoatCounter en limite le nombre par seconde.
      const resultats = [];
      for (const [chemin, extra] of [["stats/total", {}], ["stats/hits", { limit: 30, group: "day" }], ["stats/toprefs", {}],
        ["stats/locations", {}], ["stats/browsers", {}], ["stats/systems", {}], ["stats/sizes", {}]]) {
        resultats.push(await goat(chemin, { ...p, ...extra }));
        await attendre(300);
      }
      if (numero !== demande) return;
      const [total, pages, sources, pays, navigateurs, systemes, ecrans] = resultats;
      const points = (total.stats || []).map((s) => ({ libelle: s.day, valeur: s.daily || 0 }));
      const classement = (titre, donnees) => h("section", { class: "bloc" }, h("h2", {}, titre),
        tableau([titre, "Visites"], (donnees.stats || []).slice(0, 10).map((s) => [s.name || "Inconnu ou direct", nombre(s.count)])));
      const exporter = () => {
        const lignes = [["jour", "visites"], ...points.map((x) => [x.libelle, x.valeur])];
        const url = URL.createObjectURL(new Blob([lignes.map((l) => l.join(";")).join("\n")], { type: "text/csv" }));
        h("a", { href: url, download: `visites-${debut}.csv` }).click();
        URL.revokeObjectURL(url);
      };
      zone.replaceChildren(
        h("div", { class: "chiffres" },
          h("div", {}, h("strong", {}, nombre(total.total)), h("span", {}, "visites sur la période")),
          h("div", {}, h("strong", {}, nombre(Math.round((total.total || 0) / jours))), h("span", {}, "par jour en moyenne"))),
        h("section", { class: "bloc" }, h("h2", {}, "Visites par jour"), histogramme(points, "visites"),
          h("button", { type: "button", class: "bouton", onclick: exporter }, "Exporter (CSV)")),
        h("section", { class: "bloc" }, h("h2", {}, "Pages les plus lues"),
          tableau(["Page", "Adresse", "Visites"], (pages.hits || []).map((x) => [
            x.title || x.path, h("a", { href: x.path, target: "_blank", rel: "noopener" }, x.path), nombre(x.count)]))),
        h("div", { class: "grille" }, classement("Provenance", sources), classement("Pays", pays),
          classement("Navigateurs", navigateurs), classement("Systèmes", systemes), classement("Tailles d’écran", ecrans)));
    } catch (erreur) {
      if (numero === demande) zone.replaceChildren(h("p", { class: "alerte" }, erreur.message));
    }
  }
  charger();
}

/* ---------- Google Search Console ---------- */
let jetonGoogle = { valeur: "", expire: 0 };
const identifiantGoogle = () => lireLocal(CLE_GOOGLE) || CONFIG.googleClientId;

const chargerScriptGoogle = () => new Promise((resoudre, rejeter) => {
  if (window.google?.accounts) { resoudre(); return; }
  document.head.append(h("script", {
    src: "https://accounts.google.com/gsi/client", onload: resoudre,
    onerror: () => rejeter(new Error("Impossible de charger la connexion Google (bloqueur de publicités ?).")),
  }));
});

async function google(chemin, corps) {
  const reponse = await fetch(`https://www.googleapis.com/webmasters/v3/${chemin}`, {
    method: corps ? "POST" : "GET",
    headers: { Authorization: `Bearer ${jetonGoogle.valeur}`, ...(corps ? { "Content-Type": "application/json" } : {}) },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  if (!reponse.ok) {
    if (reponse.status === 401) jetonGoogle = { valeur: "", expire: 0 };
    const detail = (await reponse.json().catch(() => ({}))).error?.message;
    throw new Error(detail || `Google a répondu ${reponse.status}.`);
  }
  return reponse.json();
}

export function ecranGoogle(racine) {
  const zone = h("div", {});
  const periode = choixPeriode(() => { if (Date.now() < jetonGoogle.expire) charger(); });
  racine.replaceChildren(
    h("div", { class: "barre-action" }, h("h1", {}, "Dans Google"), periode,
      h("a", { class: "bouton", href: "https://search.google.com/search-console", target: "_blank", rel: "noopener" }, "Ouvrir Search Console")),
    zone);

  if (!identifiantGoogle()) {
    zone.replaceChildren(h("div", { class: "bloc" },
      h("h2", {}, "En attente de l’ID client Google"),
      h("ol", {},
        h("li", {}, "Vérifiez que latortuequipense.fr est validé dans Search Console."),
        h("li", {}, "Dans Google Cloud Console, créez un projet et activez « Google Search Console API »."),
        h("li", {}, "Configurez l’écran de consentement en mode test et ajoutez votre adresse comme utilisateur test."),
        h("li", {}, `Créez un ID client OAuth « application Web » avec l’origine ${CONFIG.site}.`),
        h("li", {}, "Collez cet ID (pas le code secret) dans les réglages.")),
      h("a", { class: "bouton bouton--fort", href: "#/reglages" }, "Aller aux réglages")));
    return;
  }

  async function charger() {
    zone.replaceChildren(h("p", { class: "aide" }, "Chargement…"));
    try {
      const sites = (await google("sites")).siteEntry || [];
      const domaine = new URL(CONFIG.site).hostname;
      const propriete = sites.find((s) => s.siteUrl === `sc-domain:${domaine}`) || sites.find((s) => s.siteUrl.includes(domaine));
      if (!propriete) throw new Error("Ce compte Google n’a pas accès au site dans Search Console.");
      const requete = (dimensions, limite = 25) => google(`sites/${encodeURIComponent(propriete.siteUrl)}/searchAnalytics/query`,
        { startDate: jourIso(Number(periode.value)), endDate: jourIso(0), dimensions, rowLimit: limite });
      const [total, jours, recherches, pages] = await Promise.all([requete([]), requete(["date"], 400), requete(["query"]), requete(["page"])]);
      const t = total.rows?.[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
      const pourcent = (v) => `${(v * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
      const rang = (v) => v.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
      const lignes = (donnees, premiere) => (donnees.rows || []).map((r) => [premiere(r.keys[0]), nombre(r.clicks), nombre(r.impressions), pourcent(r.ctr), rang(r.position)]);
      const colonnes = (nom) => [nom, "Clics", "Affichages", "Taux de clic", "Position"];
      const aRetravailler = { rows: (pages.rows || []).filter((r) => r.impressions >= 50 && r.ctr < 0.02) };
      const lienPage = (url) => h("a", { href: url, target: "_blank", rel: "noopener" }, url.replace(CONFIG.site, "") || "/");
      zone.replaceChildren(
        h("div", { class: "chiffres" }, [["clics", nombre(t.clicks)], ["affichages", nombre(t.impressions)], ["taux de clic", pourcent(t.ctr)], ["position moyenne", rang(t.position)]]
          .map(([l, v]) => h("div", {}, h("strong", {}, v), h("span", {}, l)))),
        h("p", { class: "aide" }, `Du ${dateFr(jourIso(Number(periode.value)))} à aujourd’hui. Google publie ses chiffres avec 2 à 3 jours de retard.`),
        h("section", { class: "bloc" }, h("h2", {}, "Clics par jour"), histogramme((jours.rows || []).map((r) => ({ libelle: r.keys[0], valeur: r.clicks })), "clics")),
        h("section", { class: "bloc" }, h("h2", {}, "Recherches"), tableau(colonnes("Recherche"), lignes(recherches, (x) => x))),
        h("section", { class: "bloc" }, h("h2", {}, "Pages"), tableau(colonnes("Page"), lignes(pages, lienPage))),
        h("section", { class: "bloc" }, h("h2", {}, "Titres et descriptions à retravailler"),
          h("p", { class: "aide" }, "Pages affichées au moins 50 fois, avec moins de 2 % de clics."),
          tableau(colonnes("Page"), lignes(aRetravailler, lienPage), "Aucune pour le moment.")));
    } catch (erreur) {
      zone.replaceChildren(h("p", { class: "alerte" }, erreur.message), boutonConnexion);
    }
  }

  const boutonConnexion = h("button", {
    type: "button", class: "bouton bouton--fort",
    onclick: async () => {
      try {
        await chargerScriptGoogle();
        window.google.accounts.oauth2.initTokenClient({
          client_id: identifiantGoogle(),
          scope: "https://www.googleapis.com/auth/webmasters.readonly",
          callback: (reponse) => {
            if (!reponse.access_token) { annoncer("Connexion Google refusée.", "erreur"); return; }
            jetonGoogle = { valeur: reponse.access_token, expire: Date.now() + (Number(reponse.expires_in) - 60) * 1000 };
            charger();
          },
        }).requestAccessToken();
      } catch (erreur) { annoncer(erreur.message, "erreur"); }
    },
  }, "Se connecter avec Google");

  if (Date.now() < jetonGoogle.expire) charger();
  else zone.replaceChildren(h("div", { class: "bloc" }, h("p", {}, "La session Google dure environ une heure et n’est pas conservée."), boutonConnexion));
}
