// Vérifie l'outillage partagé de /pwa-config.js avec un faux navigateur.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function navigateur() {
  const stockage = new Map();
  const self = {
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, v), removeItem: (k) => stockage.delete(k) },
    navigator: {},
  };
  self.self = self;
  vm.runInNewContext(`const localStorage = self.localStorage, navigator = self.navigator;` + readFileSync(new URL("../pwa-config.js", import.meta.url), "utf8"), self);
  return { config: self.TORTUE_PWA };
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
