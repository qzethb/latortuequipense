import test from "node:test";
import assert from "node:assert/strict";
import { corps, decider, lireAttente, lireNombreSignale, texteRelance, titre, total } from "../../scripts/prevenir-moderation-logique.mjs";

const a = (tortue, expression = 0) => ({ tortue, expression });
const alerte = (n) => ({ number: 7, body: corps(a(n)) });

test("rien en attente et pas d'alerte : rien à faire", () => {
  assert.equal(decider({ attente: a(0), issue: null }).action, "rien");
});

test("premiers commentaires : l'alerte est créée", () => {
  assert.equal(decider({ attente: a(1), issue: null }).action, "creer");
  assert.equal(decider({ attente: a(0, 2), issue: null }).action, "creer");
});

test("plus de commentaires qu'à la dernière alerte : relance", () => {
  assert.equal(decider({ attente: a(3), issue: alerte(2) }).action, "relancer");
  assert.equal(decider({ attente: a(1, 1), issue: alerte(1) }).action, "relancer");
});

test("même nombre : silence ; moins : mise à jour sans bruit", () => {
  assert.equal(decider({ attente: a(2), issue: alerte(2) }).action, "rien");
  assert.equal(decider({ attente: a(1), issue: alerte(3) }).action, "mettre-a-jour");
});

test("tout est relu : l'alerte se ferme", () => {
  assert.equal(decider({ attente: a(0), issue: alerte(2) }).action, "fermer");
});

test("alerte sans marque lisible : traitée comme 0, donc relancée", () => {
  assert.equal(lireNombreSignale("texte quelconque"), 0);
  assert.equal(lireNombreSignale(undefined), 0);
  assert.equal(decider({ attente: a(1), issue: { number: 1, body: "modifiée à la main" } }).action, "relancer");
});

test("le message ne contient que des nombres et le lien de la page de modération", () => {
  const texte = corps(a(2, 1), { mention: "@proprietaire" });
  assert.match(texte, /3 commentaires en attente/);
  assert.match(texte, /La Tortue : 2/);
  assert.match(texte, /Expression : 1/);
  assert.match(texte, /https:\/\/latortuequipense\.fr\/moderation\.html/);
  assert.equal(lireNombreSignale(texte), 3);
  assert.equal(titre(a(1)), "Commentaires à modérer (1)");
  assert.match(titre(a(1)), /^Commentaires à modérer/);
  assert.match(texteRelance(a(1, 1), "@proprietaire"), /^@proprietaire 2 commentaires/);
  assert.equal(total(a(4, 5)), 9);
});

test("la réponse du compteur est strictement contrôlée", () => {
  assert.deepEqual(lireAttente({ attente: { tortue: 1, expression: 2 } }), { tortue: 1, expression: 2 });
  for (const mauvais of [null, {}, { attente: null }, { attente: { tortue: "1", expression: 0 } }, { attente: { tortue: -1, expression: 0 } },
    { attente: { tortue: 1.5, expression: 0 } }, { attente: { tortue: 0 } }, { attente: { tortue: 1e9, expression: 0 } }, [], "texte"]) {
    assert.equal(lireAttente(mauvais), null, JSON.stringify(mauvais));
  }
});
