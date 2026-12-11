// Brouillons enregistrés sur cet appareil (IndexedDB : conserve aussi les images pas encore envoyées).

let base = null;
const ouvrir = () => {
  if (!base) {
    base = new Promise((resoudre, rejeter) => {
      const demande = indexedDB.open("tortue-admin", 1);
      demande.onupgradeneeded = () => demande.result.createObjectStore("brouillons", { keyPath: "cle" });
      demande.onsuccess = () => resoudre(demande.result);
      demande.onerror = () => rejeter(demande.error);
    });
  }
  return base;
};

async function operation(mode, action) {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const transaction = db.transaction("brouillons", mode);
    const demande = action(transaction.objectStore("brouillons"));
    transaction.oncomplete = () => resoudre(demande.result);
    transaction.onerror = () => rejeter(transaction.error);
  });
}

export const enregistrerBrouillon = (brouillon) => operation("readwrite", (s) => s.put(brouillon));
export const lireBrouillon = (cle) => operation("readonly", (s) => s.get(cle));
export const supprimerBrouillon = (cle) => operation("readwrite", (s) => s.delete(cle));
export const tousLesBrouillons = async () => (await operation("readonly", (s) => s.getAll()))
  .sort((a, b) => b.maj - a.maj);
