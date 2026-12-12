// Vérifie l'outillage partagé de /pwa-config.js avec un faux navigateur.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function navigateur({ push = true, permission = "default", abo = null } = {}) {
  const stockage = new Map();
  const appels = [];
  const abonnement = abo && { endpoint: "https://fcm.googleapis.com/x", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a", auth: "b" } }), unsubscribe: async () => { abo = null; } };
  const reg = { pushManager: { getSubscription: async () => abonnement, subscribe: async () => { abo = true; return { endpoint: "e", toJSON: () => ({ endpoint: "e", keys: {} }), unsubscribe: async () => {} }; } } };
  const self = {
    atob, Uint8Array, Promise, setTimeout, console,
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, v), removeItem: (k) => stockage.delete(k) },
    navigator: { serviceWorker: { ready: Promise.resolve(reg) } },
    fetch: async (url, opts) => { appels.push([url, JSON.parse(opts.body)]); return { ok: true }; },
    Notification: { permission, requestPermission: async () => "granted" },
  };
  if (push) self.PushManager = function () {};
  self.self = self;
  vm.runInNewContext(`const localStorage = self.localStorage, navigator = self.navigator, fetch = self.fetch, Notification = self.Notification;` + readFileSync(new URL("../pwa-config.js", import.meta.url), "utf8"), self);
  return { config: self.TORTUE_PWA, appels, stockage, self };
}

test("l'installation est retenue, puis oubliée si le navigateur la repropose", () => {
  const { config } = navigateur();
  assert.equal(config.installation.installee("expression"), false);
  config.installation.noter("expression");
  assert.equal(config.installation.installee("expression"), true);
  assert.equal(config.installation.installee("tortue"), false);
  config.installation.oublier("expression");
  assert.equal(config.installation.installee("expression"), false);
});

test("états des notifications : indisponible, bloqué, inactif, actif", async () => {
  assert.equal(await navigateur({ push: false }).config.notifications("expression").etat(), "indisponible");
  assert.equal(await navigateur({ permission: "denied" }).config.notifications("expression").etat(), "bloque");
  assert.equal(await navigateur().config.notifications("expression").etat(), "inactif");
  assert.equal(await navigateur({ permission: "granted", abo: true }).config.notifications("expression").etat(), "actif");
});

test("activer enregistre l'appareil sur le bon canal", async () => {
  const { config, appels } = navigateur();
  await config.notifications("expression").activer();
  assert.equal(appels.length, 1);
  assert.match(appels[0][0], /\/api\/push\/abonner$/);
  assert.equal(appels[0][1].canal, "expression");
});

test("désactiver prévient le serveur", async () => {
  const { config, appels } = navigateur({ permission: "granted", abo: true });
  await config.notifications("expression").desactiver();
  assert.match(appels[0][0], /desabonner$/);
});
