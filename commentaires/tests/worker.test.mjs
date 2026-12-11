import test from "node:test";
import assert from "node:assert/strict";
import { cleDoublon, creerGestionnaire, espaceDe, nettoyer, pseudoReserve, REGLES } from "../worker.js";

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
    async compterPageAttente(page) { return commentaires.filter((c) => c.page === page && c.statut === "attente").length; },
    async attenteParEspace() {
      const total = { tortue: 0, expression: 0 };
      for (const c of commentaires) if (c.statut === "attente") total[c.espace] += 1;
      return total;
    },
    async compterAttente() { return commentaires.filter((c) => c.statut === "attente").length; },
    async existeDoublon(page, texte) { return commentaires.some((c) => c.page === page && c.statut !== "refuse" && cleDoublon(c.texte) === cleDoublon(texte)); },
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
  for (let i = 0; i < REGLES.parDixMinutes; i += 1) assert.equal((await poster("articles/le-hussard", { texte: `Envoi numéro ${i}` })).status, 201);
  assert.equal((await poster("articles/le-hussard", { texte: "Envoi de trop" })).status, 429);
  assert.equal((await poster("articles/le-hussard", { texte: "Une autre adresse" }, { ip: "198.51.100.9" })).status, 201, "une autre adresse n'est pas touchée");
  avancer(11 * 60 * 1000);
  assert.equal((await poster("articles/le-hussard", { texte: "Après l'attente", ouvert: 0 + 1_000_000 })).status, 201);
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

/* ---- Sécurité ---------------------------------------------------------------------------------- */

test("le code et les balises sont refusés, le texte ordinaire passe", async () => {
  const { poster, stockage } = monter();
  const refuses = [
    { texte: "<script>alert(1)</script>" },
    { texte: "<img src=x onerror=alert(1)>" },
    { texte: "</p><iframe src=//evil.example>" },
    { texte: "<!-- commentaire -->" },
    { texte: "cliquez javascript:alert(document.cookie)" },
    { texte: "JaVaScRiPt :alert(1)" },
    { texte: "data:text/html;base64,PHNjcmlwdD4=" },
    { pseudo: "<svg onload=alert(1)>" },
  ];
  for (const corps of refuses) assert.equal((await poster("articles/le-hussard", corps, { ip: `192.0.2.${Math.floor(Math.random() * 200)}` })).status, 400, JSON.stringify(corps));
  assert.equal(stockage.commentaires.length, 0);
  const permis = ["Si x < 3 et y > 2 alors c'est bon.", "L'auteur dit « non » & \"oui\".", "x'); DROP TABLE commentaires;--", "&lt;b&gt; reste du texte"];
  let n = 0;
  for (const texte of permis) assert.equal((await poster("articles/le-hussard", { texte }, { ip: `198.51.100.${n += 1}` })).status, 201, texte);
  assert.equal(stockage.commentaires[2].texte, "x'); DROP TABLE commentaires;--", "stocké tel quel : la base utilise des requêtes préparées");
});

test("seuls des textes sont acceptés : pas d'objet ni de tableau", async () => {
  const { poster, stockage } = monter();
  for (const corps of [{ texte: { a: 1 } }, { texte: ["a", "b"] }, { pseudo: ["Alice", "Bob"] }, { pseudo: 12345 }, { texte: null }, { page: { toString: () => "articles/le-hussard" } }]) {
    assert.equal((await poster("articles/le-hussard", corps)).status, 400, JSON.stringify(corps));
  }
  assert.equal(stockage.commentaires.length, 0);
});

test("caractères invisibles et pseudos de façade", async () => {
  const { poster, stockage } = monter();
  let n = 0;
  const ip = () => ({ ip: `198.51.100.${n += 1}` });
  for (const pseudo of ["\u3164\u3164\u3164", "\u2800\u2800", "..", "!!", "A" + "\u0300\u0301\u0302\u0303\u0304".repeat(8)]) {
    assert.equal((await poster("articles/le-hussard", { pseudo }, ip())).status, 400, JSON.stringify(pseudo));
  }
  for (const pseudo of ["Admin", "Ad\u200Bmin", "administrateur", "ADM1N", "Modérateur", "M0dérateur", "La Tortue", "1a tortue", "Éxpression", "Expression", "Аdmin" /* A cyrillique */, "Rédaction", "Équipe de La Tortue"]) {
    assert.equal((await poster("articles/le-hussard", { pseudo }, ip())).status, 400, pseudo);
  }
  assert.equal(stockage.commentaires.length, 0);
  assert.equal(pseudoReserve("Camille"), false);
  assert.equal(pseudoReserve("Tortue-lente"), false);
  assert.equal(pseudoReserve("Lucas Expression-fan"), false);
});

test("nettoyage : sens de lecture, « tags » invisibles, accents empilés, liants d'emoji", () => {
  assert.equal(nettoyer("fichier\u202Etxt.exe", { lignes: false }), "fichiertxt.exe");
  assert.equal(nettoyer("Bonjour\u{E0041}\u{E0042} monde", { lignes: false }), "Bonjour monde");
  assert.equal(nettoyer("Ad\u200Bmin\uFEFF", { lignes: false }), "Admin");
  assert.equal(nettoyer("\u00ADmot\u180Eclé", { lignes: false }), "motclé");
  assert.equal(nettoyer("A" + "\u0300\u0301\u0302\u0303\u0304\u0305".repeat(5), { lignes: false }).length, 4, "au plus trois signes combinants");
  assert.equal(nettoyer("Écrit en français : être, où, ça.", { lignes: false }), "Écrit en français : être, où, ça.");
  assert.equal(nettoyer("👨‍👩‍👧 et 🧑🏽‍💻", { lignes: false }), "👨‍👩‍👧 et 🧑🏽‍💻", "les emojis composés sont gardés");
  assert.equal(nettoyer("A\u200DB", { lignes: false }), "AB", "un liant isolé est retiré");
  assert.equal(nettoyer(undefined, { lignes: false }), "");
  assert.equal(nettoyer({ a: 1 }, { lignes: true }), "");
});

test("liens : adresses complètes, noms de domaine nus et courriels comptent tous", async () => {
  const { poster } = monter();
  let n = 0;
  const ip = () => ({ ip: `198.51.100.${n += 1}` });
  assert.equal((await poster("articles/le-hussard", { texte: "voir gagner-argent.xyz/promo, bit.ly/abc et casino.ru" }, ip())).status, 400);
  assert.equal((await poster("articles/le-hussard", { texte: "écrivez à moi@example.com, a@b.fr ou c@d.fr" }, ip())).status, 400);
  assert.equal((await poster("articles/le-hussard", { texte: "ftp://a.example et gopher://b.example et irc://c.example" }, ip())).status, 400);
  assert.equal((await poster("articles/le-hussard", { pseudo: "boutique.shop" }, ip())).status, 400, "pas de lien dans le pseudo");
  assert.equal((await poster("articles/le-hussard", { texte: "Je l'ai lu sur lemonde.fr, très bien." }, ip())).status, 201, "un seul lien reste permis");
});

test("un même commentaire n'est pas accepté deux fois sur une page, mais l'est sur une autre", async () => {
  const { poster } = monter();
  assert.equal((await poster("articles/le-hussard", { texte: "Merci pour cet article !" })).status, 201);
  const doublon = await poster("articles/le-hussard", { texte: "  merci pour CET article !  " }, { ip: "198.51.100.20" });
  assert.equal(doublon.status, 409);
  assert.equal((await poster("critiques/une-critique", { texte: "Merci pour cet article !" }, { ip: "198.51.100.21" })).status, 201);
});

test("un doublon est reconnu malgré les accents, la casse et la ponctuation", () => {
  assert.equal(cleDoublon("Très bien écrit, merci !"), cleDoublon("TRES BIEN ECRIT... MERCI"));
  assert.equal(cleDoublon("Écrit à l'été"), cleDoublon("ecrit a l ete"));
  assert.notEqual(cleDoublon("Un autre avis"), cleDoublon("Un avis"));
});

test("les commentaires en attente d'une page ne peuvent pas la saturer", async () => {
  const { poster, stockage } = monter();
  for (let i = 0; i < REGLES.attenteParPageMax; i += 1) stockage.commentaires.push({ id: 2000 + i, page: "articles/le-hussard", espace: "tortue", pseudo: "x", texte: `en attente ${i}`, statut: "attente", cree: 1 });
  assert.equal((await poster("articles/le-hussard")).status, 409);
  assert.equal((await poster("critiques/une-critique")).status, 201, "les autres pages ne sont pas touchées");
});

test("des envois simultanés depuis une même adresse ne dépassent pas la limite", async () => {
  const { poster, stockage } = monter();
  const reponses = await Promise.all(Array.from({ length: 12 }, (_, i) => poster("articles/le-hussard", { texte: `Envoi simultané ${i}` }, { ip: "192.0.2.77" })));
  assert.ok(reponses.filter((r) => r.status === 201).length <= REGLES.parDixMinutes);
  assert.ok(stockage.commentaires.length <= REGLES.parDixMinutes);
});

test("corps de requête : type, taille et forme", async () => {
  const { stockage } = monter();
  const envoyer = (corps, entetes = {}) => new Request("https://latortuequipense.fr/api/commentaires/ajouter", { method: "POST", headers: { Origin: SITE, "CF-Connecting-IP": "198.51.100.30", ...entetes }, body: corps });
  const base = { page: "articles/le-hussard", pseudo: "Alice", texte: "Un texte.", site: "", ouvert: 990_000 };
  const gerer = creerGestionnaire({ stockage, maintenant: () => 1_000_000, pageExiste: async () => true });
  const statut = async (requete) => (await gerer(requete, ENV)).status;
  assert.equal(await statut(envoyer(JSON.stringify(base), { "Content-Type": "text/plain" })), 400, "type de contenu imposé");
  assert.equal(await statut(envoyer(JSON.stringify(base))), 400, "sans type de contenu");
  assert.equal(await statut(envoyer(JSON.stringify({ ...base, texte: "x".repeat(40_000) }), { "Content-Type": "application/json" })), 400, "corps trop gros");
  assert.equal(await statut(envoyer("{pas du json", { "Content-Type": "application/json" })), 400);
  assert.equal(await statut(envoyer("[1,2,3]", { "Content-Type": "application/json" })), 400);
  assert.equal(await statut(envoyer("null", { "Content-Type": "application/json" })), 400);
  assert.equal(await statut(envoyer(new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]), { "Content-Type": "application/json" })), 400, "octets qui ne sont pas de l'UTF-8");
  assert.equal(await statut(envoyer(JSON.stringify(base), { "Content-Type": "application/json; charset=utf-8" })), 201);
});

test("les champs imposés par le client sont ignorés (statut, espace, identifiant)", async () => {
  const { poster, stockage } = monter();
  await poster("articles/le-hussard", { statut: "publie", espace: "expression", id: 99, cree: 5 });
  const c = stockage.commentaires[0];
  assert.equal(c.statut, "attente");
  assert.equal(c.espace, "tortue");
  assert.notEqual(c.id, 99);
  assert.notEqual(c.cree, 5);
});

test("décisions piégées : type d'identifiant, noms hérités d'objet", async () => {
  const { poster, appeler, stockage } = monter();
  await poster("articles/le-hussard");
  const id = stockage.commentaires[0].id;
  for (const corps of [{ id: true, action: "publier" }, { id: [id], action: "publier" }, { id: String(id), action: "publier" }, { id, action: "constructor" }, { id, action: "toString" }, { id, action: "__proto__" }, { id: 1.5, action: "publier" }, { id: -1, action: "publier" }]) {
    assert.equal((await appeler("decision", { methode: "POST", cle: CLE_TORTUE, corps })).status, 400, JSON.stringify(corps));
  }
  assert.equal(stockage.commentaires[0].statut, "attente");
});

test("toutes les réponses portent des en-têtes de sécurité", async () => {
  const { appeler, poster } = monter();
  const reponses = [await appeler("liste?page=articles/le-hussard"), await appeler("role"), await appeler("inconnu"), await poster("articles/le-hussard")];
  for (const r of reponses) {
    assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
    assert.match(r.headers.get("Content-Security-Policy"), /default-src 'none'/);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.equal(r.headers.get("Referrer-Policy"), "no-referrer");
    assert.match(r.headers.get("Content-Type"), /^application\/json/);
  }
});

test("le compteur public ne donne que des nombres, par espace", async () => {
  const { poster, appeler, stockage } = monter();
  assert.deepEqual((await (await appeler("attente")).json()).attente, { tortue: 0, expression: 0 });
  await poster("articles/le-hussard", { texte: "Premier" }, { ip: "198.51.100.40" });
  await poster("expression/2026-12", { texte: "Deuxième" }, { ip: "198.51.100.41" });
  await poster("expression/2026-12", { texte: "Troisième" }, { ip: "198.51.100.42" });
  const reponse = await appeler("attente");
  const brut = await reponse.text();
  assert.deepEqual(JSON.parse(brut), { attente: { tortue: 1, expression: 2 } });
  assert.ok(!/Premier|Deuxième|Alice/.test(brut), "aucun texte ni pseudo");
  stockage.commentaires[0].statut = "publie";
  assert.deepEqual((await (await appeler("attente")).json()).attente, { tortue: 0, expression: 2 });
  assert.equal((await appeler("attente", { methode: "POST" })).status, 404, "lecture seule");
});
