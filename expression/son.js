"use strict";

// Bruits de pages : de vrais enregistrements (dossier sons/, domaine public).
// À chaque page tournée, une prise différente de la précédente.

const Son = (() => {
  const NOMBRE = 6;
  let contexte = null;
  let actif = true;
  let prises = [];
  let derniere = -1;
  try { actif = localStorage.getItem("expression-son") !== "non"; } catch {}

  // Les fichiers sont téléchargés dès l'ouverture, décodés au premier geste.
  const fichiers = Array.from({ length: NOMBRE }, (_, i) =>
    fetch(`sons/page-${i + 1}.wav`)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .catch(() => null));

  function decoder(ctx) {
    fichiers.forEach(async (fichier) => {
      const octets = await fichier;
      // Forme à rappel : la seule comprise par les anciens Safari.
      if (octets) ctx.decodeAudioData(octets.slice(0), (prise) => prises.push(prise), () => {});
    });
  }

  return {
    get actif() { return actif; },
    get pret() { return prises.length; },
    basculer() {
      actif = !actif;
      try { localStorage.setItem("expression-son", actif ? "oui" : "non"); } catch {}
      return actif;
    },
    // À appeler depuis un geste du visiteur (exigence des navigateurs).
    reveiller() {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!actif || !Audio) return;
      if (!contexte) {
        contexte = new Audio();
        decoder(contexte);
      }
      if (contexte.state === "suspended") contexte.resume();
    },
    jouer() {
      this.reveiller();
      if (!actif || !contexte || !prises.length) return;
      let choix = Math.floor(Math.random() * prises.length);
      if (choix === derniere) choix = (choix + 1) % prises.length;
      derniere = choix;
      const source = contexte.createBufferSource();
      source.buffer = prises[choix];
      source.playbackRate.value = 0.94 + Math.random() * 0.12;
      const volume = contexte.createGain();
      volume.gain.value = 0.6;
      source.connect(volume).connect(contexte.destination);
      source.start();
    },
  };
})();
