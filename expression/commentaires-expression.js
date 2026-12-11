// Expression : fenêtre « Commentaires » du numéro en cours (voir /commentaires.js et le Worker des commentaires).
(() => {
  "use strict";

  const bouton = document.getElementById("ouvrir-commentaires");
  const dialogue = document.getElementById("commentaires-expression");
  if (!bouton || !dialogue || !window.Commentaires) {
    if (bouton) bouton.hidden = true;
    return;
  }
  const contenu = dialogue.querySelector(".commentaires-contenu");
  let monte = null; // { id } du numéro dont les commentaires sont affichés

  // Le numéro affiché : celui de l'adresse (?n=2026-12), sinon le plus récent.
  async function numeroCourant() {
    const demande = (new URLSearchParams(window.location.search).get("n") || "").toLowerCase();
    if (/^[a-z0-9][a-z0-9-]{0,30}$/.test(demande)) return demande;
    try {
      const liste = await (await fetch("numeros.json")).json();
      const id = String(liste[0] && liste[0].id || "").toLowerCase();
      return /^[a-z0-9][a-z0-9-]{0,30}$/.test(id) ? id : null;
    } catch (erreur) {
      return null;
    }
  }

  bouton.addEventListener("click", async () => {
    const id = await numeroCourant();
    if (!id) return;
    if (!monte || monte.id !== id) {
      contenu.replaceChildren();
      window.Commentaires.monter(contenu, `expression/${id}`, { titre: "Commentaires" });
      monte = { id };
    }
    dialogue.showModal();
  });

  document.getElementById("fermer-commentaires").addEventListener("click", () => dialogue.close());
  // Un clic en dehors de la fenêtre la ferme aussi.
  dialogue.addEventListener("click", (evenement) => { if (evenement.target === dialogue) dialogue.close(); });
})();
