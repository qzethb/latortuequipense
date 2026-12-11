// Réduit les images trop lourdes avant envoi. Renvoie le fichier d'origine si le résultat n'est pas plus léger.
export async function compresser(fichier, largeurMax = 1600) {
  // GIF (animations) et WebP (déjà compressé) sont laissés tels quels.
  if (!["image/jpeg", "image/png"].includes(fichier.type)) return fichier;
  try {
    const image = await createImageBitmap(fichier);
    const echelle = Math.min(1, largeurMax / image.width);
    if (echelle === 1 && fichier.size < 400 * 1024) return fichier;
    const toile = new OffscreenCanvas(Math.round(image.width * echelle), Math.round(image.height * echelle));
    toile.getContext("2d").drawImage(image, 0, 0, toile.width, toile.height);
    // Un PNG reste un PNG (graphiques nets, transparence).
    const resultat = await toile.convertToBlob({ type: fichier.type, quality: 0.85 });
    return resultat.size < fichier.size ? new File([resultat], fichier.name, { type: fichier.type }) : fichier;
  } catch {
    return fichier;
  }
}
