import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { test } from "node:test";
import worker from "../worker.js";

// Un espace de stockage factice, avec les seules fonctions de Workers KV que le Worker utilise.
class FauxKV {
  constructor() { this.entrees = new Map(); this.ecritures = 0; }
  async getWithMetadata(cle) {
    const entree = this.entrees.get(cle);
    return entree ? { value: entree.value, metadata: entree.metadata } : { value: null, metadata: null };
  }
  async put(cle, value, options = {}) {
    this.ecritures += 1;
    this.entrees.set(cle, { value, metadata: options.metadata ?? null });
  }
  async delete(cle) { this.entrees.delete(cle); }
  async list({ cursor, limit = 1000 } = {}) {
    const cles = [...this.entrees.keys()];
    const debut = cursor ? Number(cursor) : 0;
    const page = cles.slice(debut, debut + limit);
    const fin = debut + page.length;
    return {
      keys: page.map((name) => ({ name, metadata: this.entrees.get(name).metadata })),
      list_complete: fin >= cles.length,
      cursor: String(fin),
    };
  }
}

const SITE = "https://latortuequipense.fr";
const JETON = "jeton-de-test-assez-long-pour-etre-accepte";

const nouvelEnv = () => ({ ABONNES: new FauxKV(), ENVOI_TOKEN: JETON });

// Un abonnement réaliste : vraie clé P-256 (87 caractères) et secret d'authentification de 16 octets (22 caractères).
function abonnementDeTest(hote = "https://fcm.googleapis.com/fcm/send/abc123") {
  const cle = createECDH("prime256v1");
  cle.generateKeys();
  return {
    endpoint: hote,
    keys: {
      p256dh: cle.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
}

const appel = (chemin, { methode = "POST", corps, origine = SITE, jeton, type = "application/json" } = {}) => {
  const entetes = {};
  if (corps !== undefined) entetes["Content-Type"] = type;
  if (origine) entetes.Origin = origine;
  if (jeton) entetes.Authorization = `Bearer ${jeton}`;
  return new Request(`${SITE}/api/push/${chemin}`, {
    method: methode,
    headers: entetes,
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
};

test("une inscription valide est enregistrée, puis reconnue sans nouvelle écriture", async () => {
  const env = nouvelEnv();
  const abonnement = abonnementDeTest();

  const premiere = await worker.fetch(appel("abonner", { corps: abonnement }), env);
  assert.equal(premiere.status, 201);
  assert.deepEqual(await premiere.json(), { ok: true, nouveau: true });

  const seconde = await worker.fetch(appel("abonner", { corps: abonnement }), env);
  assert.equal(seconde.status, 200);
  assert.deepEqual(await seconde.json(), { ok: true, nouveau: false });
  assert.equal(env.ABONNES.ecritures, 1, "la seconde inscription ne doit rien écrire (quota d'écritures)");
});

test("les inscriptions suspectes sont refusées", async () => {
  const env = nouvelEnv();
  const bon = abonnementDeTest();

  const autreHote = await worker.fetch(appel("abonner", { corps: { ...bon, endpoint: "https://evil.example/push/1" } }), env);
  assert.equal(autreHote.status, 400);

  const http = await worker.fetch(appel("abonner", { corps: { ...bon, endpoint: "http://fcm.googleapis.com/fcm/send/1" } }), env);
  assert.equal(http.status, 400);

  const faussesCles = await worker.fetch(appel("abonner", { corps: { ...bon, keys: { p256dh: "court", auth: "court" } } }), env);
  assert.equal(faussesCles.status, 400);

  const sansOrigine = await worker.fetch(appel("abonner", { corps: bon, origine: "" }), env);
  assert.equal(sansOrigine.status, 403);

  const autreOrigine = await worker.fetch(appel("abonner", { corps: bon, origine: "https://evil.example" }), env);
  assert.equal(autreOrigine.status, 403);

  const pasDeJson = await worker.fetch(appel("abonner", { corps: bon, type: "text/plain" }), env);
  assert.equal(pasDeJson.status, 400);

  assert.equal(env.ABONNES.ecritures, 0);
});

test("la liste des abonnés exige le jeton", async () => {
  const env = nouvelEnv();
  await worker.fetch(appel("abonner", { corps: abonnementDeTest() }), env);

  const sansJeton = await worker.fetch(appel("abonnes", { methode: "GET" }), env);
  assert.equal(sansJeton.status, 401);

  const mauvaisJeton = await worker.fetch(appel("abonnes", { methode: "GET", jeton: "mauvais-jeton-mauvais-jeton-mauvais" }), env);
  assert.equal(mauvaisJeton.status, 401);

  const sansJetonConfigure = await worker.fetch(appel("abonnes", { methode: "GET", jeton: JETON }), { ABONNES: env.ABONNES });
  assert.equal(sansJetonConfigure.status, 401, "sans jeton configuré, l'accès reste fermé");

  const bon = await worker.fetch(appel("abonnes", { methode: "GET", jeton: JETON }), env);
  assert.equal(bon.status, 200);
  const { nombre, abonnes } = await bon.json();
  assert.equal(nombre, 1);
  assert.equal(abonnes[0].endpoint, "https://fcm.googleapis.com/fcm/send/abc123");
  assert.ok(abonnes[0].keys.p256dh && abonnes[0].keys.auth);
});

test("se désabonner supprime l'appareil", async () => {
  const env = nouvelEnv();
  const abonnement = abonnementDeTest();
  await worker.fetch(appel("abonner", { corps: abonnement }), env);

  const reponse = await worker.fetch(appel("desabonner", { corps: { endpoint: abonnement.endpoint } }), env);
  assert.equal(reponse.status, 200);
  assert.equal(env.ABONNES.entrees.size, 0);
});

test("« retirer » supprime les abonnements expirés et ignore les adresses douteuses", async () => {
  const env = nouvelEnv();
  const a = abonnementDeTest("https://fcm.googleapis.com/fcm/send/a");
  const b = abonnementDeTest("https://updates.push.services.mozilla.com/wpush/v2/b");
  await worker.fetch(appel("abonner", { corps: a }), env);
  await worker.fetch(appel("abonner", { corps: b }), env);

  const sansJeton = await worker.fetch(appel("retirer", { corps: { endpoints: [a.endpoint] } }), env);
  assert.equal(sansJeton.status, 401);

  const reponse = await worker.fetch(
    appel("retirer", { corps: { endpoints: [a.endpoint, "https://evil.example/x", 42] }, jeton: JETON }),
    env,
  );
  assert.equal(reponse.status, 200);
  assert.equal((await reponse.json()).retires, 1);
  assert.equal(env.ABONNES.entrees.size, 1);
});

test("les adresses et méthodes inconnues sont refusées", async () => {
  const env = nouvelEnv();
  assert.equal((await worker.fetch(appel("inconnue", { corps: {} }), env)).status, 404);
  assert.equal((await worker.fetch(appel("abonner", { methode: "GET" }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(`${SITE}/autre/chemin`), env)).status, 404);
});

test("chaque appareil n'est abonné qu'au canal de son application", async () => {
  const env = nouvelEnv();
  const tortue = abonnementDeTest("https://fcm.googleapis.com/fcm/send/tortue");
  const expression = abonnementDeTest("https://fcm.googleapis.com/fcm/send/expression");
  const ancien = abonnementDeTest("https://fcm.googleapis.com/fcm/send/ancien");

  assert.equal((await worker.fetch(appel("abonner", { corps: { ...tortue, canal: "tortue" } }), env)).status, 201);
  assert.equal((await worker.fetch(appel("abonner", { corps: { ...expression, canal: "expression" } }), env)).status, 201);
  // Une page d'avant les canaux n'envoie pas de canal : c'est La Tortue.
  assert.equal((await worker.fetch(appel("abonner", { corps: ancien }), env)).status, 201);
  assert.equal((await worker.fetch(appel("abonner", { corps: { ...tortue, canal: "inconnu" } }), env)).status, 400);

  const liste = async (canal) => (await (await worker.fetch(
    appel(`abonnes${canal ? `?canal=${canal}` : ""}`, { methode: "GET", jeton: JETON }), env)).json()).abonnes.map((a) => a.endpoint.split("/").pop());

  assert.deepEqual((await liste("tortue")).sort(), ["ancien", "tortue"]);
  assert.deepEqual(await liste("expression"), ["expression"]);
  assert.equal((await liste()).length, 3);
  assert.equal((await worker.fetch(appel("abonnes?canal=autre", { methode: "GET", jeton: JETON }), env)).status, 400);
});
