import test from "node:test";
import assert from "node:assert/strict";
import { creerGestionnaire, espaceDe, nettoyer, REGLES } from "../worker.js";

const SITE = "https://latortuequipense.fr";
const CLE_TORTUE = "cle-moderation-tortue-0123456789abcdef";
const CLE_EXPRESSION = "cle-moderation-expression-0123456789abcdef";
const ENV = {
  ORIGINES_AUTORISEES: SITE,
  SITE,
  SEL_IP: "sel-de-test",
  ADMIN_TORTUE_TOKEN: CLE_TORTUE,
  ADMIN_EXPRESSION_TOKEN: CLE_EXPRESSION,
};

// Stockage en mémoire, avec la même interface que le stockage D1.
function stockageMemoire() {
  const commentaires = [];
  const limites = [];
  let prochain = 1;
  return {
    commentaires,
    limites,
    async compterPage(page) { return commentaires.filter((c) => c.page === page && c.statut !== "refuse").length; },
    async compterLimite(h, depuis) { return limites.filter((l) => l.h === h && l.t > depuis).length; },
    async noterLimite(h, t) {
      for (let i = limites.length - 1; i >= 0; i -= 1) if (limites[i].t < t - 86400000) limites.splice(i, 1);
      limites.push({ h, t });
    },
    async ajouter(c) { commentaires.push({ id: prochain++, statut: "attente", ...c }); },
    async publies(page) {
      return commentaires.filter((c) => c.page === page && c.statut === "publie")
        .map(({ id, pseudo, texte, cree }) => ({ id, pseudo, texte, cree }));
    },
    async lister(espaces, statut) {
      return commentaires.filter((c) => espaces.includes(c.espace) && (statut === "tous" || c.statut === statut));
    },
    async decompte(espaces) {
      const total = { attente: 0, publie: 0, refuse: 0 };
      for (const c of commentaires) if (espaces.includes(c.espace)) total[c.statut] += 1;
      return total;
    },
    async trouver(id) { return commentaires.find((c) => c.id === id) || null; },
    async changerStatut(id, statut) { commentaires.find((c) => c.id === id).statut = statut; },
    async supprimer(id) { commentaires.splice(commentaires.findIndex((c) => c.id === id), 1); },
  };
}

function monter({ pages = ["articles/le-hussard", "critiques/une-critique", "expression/2026-12"], t0 = 1_000_000 } = {}) {
  const stockage = stockageMemoire();
  let horloge = t0;
  const gerer = creerGestionnaire({
    stockage,
    maintenant: () => horloge,
    pageExiste: async (page) => pages.includes(page),
  });
  const appeler = (chemin, { methode = "GET", corps, cle, origine = SITE, ip = "203.0.113.7" } = {}) => gerer(
    new Request(`${SITE}/api/commentaires/${chemin}`, {
      method: methode,
      headers: {
        ...(corps ? { "Content-Type": "application/json" } : {}),
        ...(cle ? { Authorization: `Bearer ${cle}` } : {}),
        ...(origine ? { Origin: origine } : {}),
        "CF-Connecting-IP": ip,
      },
      body: corps ? JSON.stringify(corps) : undefined,
    }),
    ENV,
  );
  const poster = (page, extra = {}, options = {}) => appeler("ajouter", {
    methode: "POST",
    corps: { page, pseudo: "Alice", texte: "Un article très intéressant.", site: "", ouvert: horloge - 10_000, ...extra },
    ...options,
  });
  return { stockage, appeler, poster, avancer: (ms) => { horloge += ms; }, heure: () => horloge };
}

test("un commentaire déposé attend la relecture et n'est pas public", async () => {
  const { poster, appeler, stockage } = monter();
  const reponse = await poster("articles/le-hussard");
  assert.equal(reponse.status, 201);
  assert.equal(stockage.commentaires[0].statut, "attente");
  assert.equal(stockage.commentaires[0].espace, "tortue");
  const publique = await (await appeler("liste?page=articles/le-hussard")).json();
  assert.deepEqual(publique.commentaires, []);
});

test("après publication, le commentaire est visible, sans autre donnée que pseudo, texte et date", async () => {
  const { poster, appeler } = monter();
  await poster("articles/le-hussard");
  const decision = await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps: { id: 1, action: "publier" } });
  assert.equal(decision.status, 200);
  const { commentaires } = await (await appeler("liste?page=articles/le-hussard")).json();
  assert.equal(commentaires.length, 1);
  assert.deepEqual(Object.keys(commentaires[0]).sort(), ["cree", "id", "pseudo", "texte"]);
});

test("les commentaires d'Expression vont dans l'espace « expression »", async () => {
  const { poster, stockage } = monter();
  assert.equal((await poster("expression/2026-12")).status, 201);
  assert.equal(stockage.commentaires[0].espace, "expression");
  assert.equal(espaceDe("critiques/x"), "tortue");
});

test("des entrées suspectes sont refusées", async () => {
  const { poster, appeler, stockage } = monter();
  assert.equal((await poster("../../etc/passwd")).status, 400);
  assert.equal((await poster("articles/inexistant")).status, 404);
  assert.equal((await poster("articles/le-hussard", { pseudo: "A" })).status, 400);
  assert.equal((await poster("articles/le-hussard", { texte: "x".repeat(REGLES.texteMax + 1) })).status, 400);
  assert.equal((await poster("articles/le-hussard", { texte: "Voir https://a.fr et https://b.fr et https://c.fr" })).status, 400);
  assert.equal((await poster("articles/le-hussard", {}, { origine: "https://autre.example" })).status, 403);
  assert.equal((await poster("articles/le-hussard", {}, { origine: null })).status, 403);
  assert.equal((await appeler("ajouter", { methode: "POST", corps: ["pas", "un", "objet"], origine: null })).status, 403, "sans origine : refus avant tout");
  assert.equal((await appeler("ajouter", { methode: "POST", corps: ["pas", "un", "objet"] })).status, 400, "corps qui n'est pas un objet de commentaire");
  assert.equal(stockage.commentaires.length, 0);
});

test("le piège à robots et le délai minimal bloquent les envois automatiques", async () => {
  const { poster, stockage, heure } = monter();
  const piege = await poster("articles/le-hussard", { site: "http://spam.example" });
  assert.equal(piege.status, 202, "le robot croit avoir réussi");
  assert.equal(stockage.commentaires.length, 0);
  assert.equal((await poster("articles/le-hussard", { ouvert: heure() - 500 })).status, 429);
  assert.equal((await poster("articles/le-hussard", { ouvert: "n'importe quoi" })).status, 429);
  assert.equal(stockage.commentaires.length, 0);
});

test("trop de commentaires depuis la même adresse : limité, puis libéré", async () => {
  const { poster, avancer, stockage } = monter();
  for (let i = 0; i < REGLES.parDixMinutes; i += 1) assert.equal((await poster("articles/le-hussard")).status, 201);
  assert.equal((await poster("articles/le-hussard")).status, 429);
  assert.equal((await poster("articles/le-hussard", {}, { ip: "198.51.100.9" })).status, 201, "une autre adresse n'est pas touchée");
  avancer(11 * 60 * 1000);
  assert.equal((await poster("articles/le-hussard", { ouvert: 0 + 1_000_000 })).status, 201);
  // L'adresse n'est jamais conservée telle quelle : uniquement une empreinte.
  assert.ok(stockage.limites.every((l) => /^[0-9a-f]{64}$/.test(l.h)));
  assert.ok(!JSON.stringify(stockage).includes("203.0.113.7"));
});

test("la page de commentaires est limitée", async () => {
  const { poster, stockage } = monter();
  for (let i = 0; i < REGLES.parPageMax; i += 1) stockage.commentaires.push({ id: 1000 + i, page: "articles/le-hussard", espace: "tortue", pseudo: "x", texte: "y", statut: "publie", cree: 1 });
  assert.equal((await poster("articles/le-hussard")).status, 409);
});

test("la clé Expression ne voit, ne modère ni ne supprime rien de La Tortue", async () => {
  const { poster, appeler, stockage, avancer } = monter();
  await poster("articles/le-hussard");        // id 1 : tortue
  avancer(11 * 60 * 1000);
  await poster("expression/2026-12");         // id 2 : expression

  const vueExpression = await (await appeler("moderation", { cle: CLE_EXPRESSION })).json();
  assert.equal(vueExpression.role, "expression");
  assert.deepEqual(vueExpression.commentaires.map((c) => c.id), [2]);
  assert.deepEqual(vueExpression.decompte, { attente: 1, publie: 0, refuse: 0 });

  for (const action of ["publier", "refuser", "supprimer"]) {
    const essai = await appeler("decision", { methode: "POST", cle: CLE_EXPRESSION, corps: { id: 1, action } });
    assert.equal(essai.status, 404, `${action} sur La Tortue doit échouer`);
  }
  assert.equal(stockage.commentaires.find((c) => c.id === 1).statut, "attente");

  assert.equal((await appeler("decision", { methode: "POST", cle: CLE_EXPRESSION, corps: { id: 2, action: "publier" } })).status, 200);
});

test("la clé La Tortue modère les deux espaces", async () => {
  const { poster, appeler, avancer } = monter();
  await poster("articles/le-hussard");
  avancer(11 * 60 * 1000);
  await poster("expression/2026-12");
  const vue = await (await appeler("moderation", { cle: CLE_TORTUE })).json();
  assert.equal(vue.role, "tortue");
  assert.deepEqual(vue.commentaires.map((c) => c.id).sort(), [1, 2]);
  assert.equal((await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps: { id: 2, action: "supprimer" } })).status, 200);
  assert.equal((await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps: { id: 1, action: "refuser" } })).status, 200);
  const apres = await (await appeler("moderation?statut=tous", { cle: CLE_TORTUE })).json();
  assert.deepEqual(apres.commentaires.map((c) => [c.id, c.statut]), [[1, "refuse"]]);
});

test("sans bonne clé, la modération est fermée", async () => {
  const { appeler } = monter();
  assert.equal((await appeler("moderation")).status, 401);
  assert.equal((await appeler("moderation", { cle: "mauvaise" })).status, 401);
  assert.equal((await appeler("role", { cle: "mauvaise" })).status, 401);
  assert.equal((await appeler("decision", { methode: "POST", cle: "mauvaise", corps: { id: 1, action: "publier" } })).status, 401);
  assert.equal((await appeler("decision", { methode: "POST", corps: { id: 1, action: "publier" }, origine: "https://autre.example", cle: CLE_TORTUE })).status, 403);
  assert.equal((await appeler("role", { cle: CLE_EXPRESSION })).status, 200);
});

test("une clé non configurée ou trop courte n'ouvre jamais l'accès", async () => {
  const stockage = stockageMemoire();
  const gerer = creerGestionnaire({ stockage });
  const requete = (cle) => new Request(`${SITE}/api/commentaires/role`, { headers: { Authorization: `Bearer ${cle}` } });
  assert.equal((await gerer(requete(""), { ...ENV, ADMIN_TORTUE_TOKEN: undefined, ADMIN_EXPRESSION_TOKEN: "" })).status, 401);
  assert.equal((await gerer(requete("court"), { ...ENV, ADMIN_TORTUE_TOKEN: "court", ADMIN_EXPRESSION_TOKEN: "court" })).status, 401);
  assert.equal((await gerer(requete("undefined"), { ...ENV, ADMIN_TORTUE_TOKEN: undefined })).status, 401);
});

test("décisions invalides et routes inconnues", async () => {
  const { poster, appeler } = monter();
  await poster("articles/le-hussard");
  assert.equal((await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps: { id: 1, action: "détruire" } })).status, 400);
  assert.equal((await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps: { id: "1; DROP TABLE", action: "publier" } })).status, 400);
  assert.equal((await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps: { id: 99, action: "publier" } })).status, 404);
  assert.equal((await appeler("moderation?statut=nimporte", { cle: CLE_TORTUE })).status, 400);
  assert.equal((await appeler("inconnu")).status, 404);
  assert.equal((await appeler("liste?page=articles/..%2Fadmin")).status, 400);
});

test("le texte est nettoyé : caractères de contrôle et espaces superflus", () => {
  assert.equal(nettoyer("  Bonjour\u0000   le​ monde \r\n\r\n\r\n\r\nfin ", { lignes: true }), "Bonjour le monde\n\nfin");
  assert.equal(nettoyer("  Al\nice  ", { lignes: false }), "Al ice");
});
