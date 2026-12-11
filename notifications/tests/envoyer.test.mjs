import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adressesDuPlan,
  construireNotifications,
  construireNotificationsNumeros,
  decoderEntites,
  envoyerATous,
  nouveauxNumeros,
  nouvellesPublications,
  principal,
  titreDeLaPage,
} from "../envoyer.mjs";
import { hotePushAutorise } from "../validation.js";

const plan = (...adresses) => `<?xml version="1.0"?><urlset>${adresses.map((a) => `<url><loc>${a}</loc></url>`).join("")}</urlset>`;
const S = "https://latortuequipense.fr";

test("le plan du site : seules les nouvelles pages d'articles et de critiques comptent", () => {
  const avant = plan(`${S}/`, `${S}/articles/ancien.html`);
  const apres = plan(`${S}/`, `${S}/articles/ancien.html`, `${S}/articles/nouveau.html`, `${S}/critiques/livre.html`, `${S}/newsletter.html`);
  assert.deepEqual(adressesDuPlan(avant), [`${S}/`, `${S}/articles/ancien.html`]);
  assert.deepEqual(nouvellesPublications(avant, apres), [`${S}/articles/nouveau.html`, `${S}/critiques/livre.html`]);
  assert.deepEqual(nouvellesPublications(apres, apres), []);
});

test("le titre est lu dans le h1, entités et balises comprises", () => {
  assert.equal(titreDeLaPage("<h1>Le grand retour de la peine de mort</h1>"), "Le grand retour de la peine de mort");
  assert.equal(
    titreDeLaPage('<h1 class="critique-titre"><em>L&#x27;évènement Anthropocène</em> — Bonneuil &amp; Fressoz</h1>'),
    "L'évènement Anthropocène — Bonneuil & Fressoz",
  );
  assert.equal(titreDeLaPage("<p>pas de titre</p>"), "");
  assert.equal(decoderEntites("a &lt;b&gt; &#233; &inconnue;"), "a <b> é &inconnue;");
});

test("une notification par publication, ou un regroupement au-delà de trois", () => {
  const un = construireNotifications([{ type: "articles", slug: "mon-article", titre: "Mon article" }]);
  assert.deepEqual(un, [{
    title: "La Tortue · Nouvel article",
    body: "Mon article",
    url: "/articles/mon-article.html",
    tag: "articles-mon-article",
  }]);

  const critique = construireNotifications([{ type: "critiques", slug: "x", titre: "X" }]);
  assert.equal(critique[0].title, "La Tortue · Nouvelle critique");

  const beaucoup = construireNotifications(Array.from({ length: 5 }, (_, i) => ({ type: "articles", slug: `a${i}`, titre: `A${i}` })));
  assert.equal(beaucoup.length, 1);
  assert.equal(beaucoup[0].body, "5 nouvelles publications");
  assert.equal(beaucoup[0].url, "/");
});

test("l'envoi compte les réussites, les échecs et les abonnements expirés", async () => {
  const abonnes = ["ok", "expire", "panne"].map((nom) => ({
    endpoint: `https://fcm.googleapis.com/fcm/send/${nom}`,
    keys: { p256dh: "x", auth: "y" },
  }));
  const envois = [];
  const envoi = async (abonne, charge, options) => {
    envois.push({ endpoint: abonne.endpoint, charge: JSON.parse(charge), options });
    if (abonne.endpoint.endsWith("/expire")) throw Object.assign(new Error("Gone"), { statusCode: 410 });
    if (abonne.endpoint.endsWith("/panne")) throw Object.assign(new Error("Boum"), { statusCode: 500 });
  };

  const resultat = await envoyerATous([{ title: "T", body: "B", url: "/" }], abonnes, { envoi });
  assert.equal(resultat.envoyes, 1);
  assert.equal(resultat.echecs, 1);
  assert.deepEqual(resultat.expires, ["https://fcm.googleapis.com/fcm/send/expire"]);
  assert.equal(envois.length, 3);
  assert.equal(envois[0].options.TTL, 86400);
});

test("sans secrets, le script ne fait rien et ne plante pas", async () => {
  const sortie = [];
  const origine = console.log;
  console.log = (...args) => sortie.push(args.join(" "));
  try {
    assert.equal(await principal(["nouveautes", "a.xml", "b.xml"], {}), 0);
  } finally {
    console.log = origine;
  }
  assert.match(sortie.join("\n"), /non configurées/);
});

test("seuls les vrais services de notification sont acceptés", () => {
  for (const bonne of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ]) assert.equal(hotePushAutorise(bonne), true, bonne);

  for (const mauvaise of [
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://evil.example/fcm.googleapis.com",
    "https://fcm.googleapis.com.evil.example/x",
    "https://user:pass@fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x",
    "https://localhost/x",
    "pas une adresse",
  ]) assert.equal(hotePushAutorise(mauvaise), false, mauvaise);
});

test("un nouveau numéro d'Expression est détecté et annoncé", () => {
  const avant = JSON.stringify([{ id: "2026-12", titre: "Numéro 1" }]);
  const apres = JSON.stringify([{ id: "2027-02", titre: "Numéro 2" }, { id: "2026-12", titre: "Numéro 1" }]);
  const nouveaux = nouveauxNumeros(avant, apres);
  assert.deepEqual(nouveaux.map((n) => n.id), ["2027-02"]);
  assert.deepEqual(construireNotificationsNumeros(nouveaux), [{
    title: "Expression · Nouveau numéro",
    body: "Numéro 2",
    url: "/expression/?n=2027-02",
    tag: "expression-2027-02",
  }]);
  assert.deepEqual(nouveauxNumeros(apres, apres), []);
  // Identifiant douteux : ignoré.
  assert.deepEqual(nouveauxNumeros("[]", JSON.stringify([{ id: "../x", titre: "?" }])), []);
});
