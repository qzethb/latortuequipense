"""Ajoute (ou remplace) un numéro dans la liseuse Expression.

Usage :
    python expression/ajouter-numero.py "chemin/vers/numero.pdf" 2026-12-18

La date sert à classer les numéros. Le nom affiché (« Numéro 2 », « Numéro 3 »…)
est attribué tout seul ; on peut en imposer un autre en troisième argument.

Nécessite PyMuPDF et Pillow :  pip install pymupdf pillow
"""
import json
import re
import shutil
import sys
from pathlib import Path

import pymupdf
from PIL import Image

RACINE = Path(__file__).resolve().parent
LARGEUR = 1400  # largeur des pages en pixels : assez net pour zoomer


def main():
    if len(sys.argv) not in (3, 4) or not re.fullmatch(r"[a-z0-9-]+", sys.argv[2]):
        sys.exit(__doc__)
    source, identifiant = Path(sys.argv[1]), sys.argv[2]

    dossier = RACINE / "numeros" / identifiant
    dossier.mkdir(parents=True, exist_ok=True)
    for ancien in dossier.glob("page-*.webp"):
        ancien.unlink()

    with pymupdf.open(source) as pdf:
        for i, page in enumerate(pdf, start=1):
            echelle = LARGEUR / page.rect.width
            pix = page.get_pixmap(matrix=pymupdf.Matrix(echelle, echelle), alpha=False)
            image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            image.save(dossier / f"page-{i:02d}.webp", quality=80, method=6)
        nombre = len(pdf)
        largeur, hauteur = pdf[0].rect.width, pdf[0].rect.height

    nom_pdf = f"expression-{identifiant}.pdf"
    shutil.copyfile(source, dossier / nom_pdf)

    liste = RACINE / "numeros.json"
    numeros = json.loads(liste.read_text(encoding="utf-8")) if liste.exists() else []
    ancien = next((n for n in numeros if n["id"] == identifiant), None)
    numeros = [n for n in numeros if n["id"] != identifiant]
    titre = (sys.argv[3] if len(sys.argv) == 4
             else ancien["titre"] if ancien else f"Numéro {len(numeros) + 1}")
    numeros.append({
        "id": identifiant,
        "titre": titre,
        "pages": nombre,
        "ratio": round(largeur / hauteur, 5),
        "pdf": nom_pdf,
    })
    # Le plus récent en premier : c'est lui qui s'ouvre par défaut.
    numeros.sort(key=lambda n: n["id"], reverse=True)
    liste.write_text(json.dumps(numeros, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{titre} : {nombre} pages ajoutées dans {dossier}")


if __name__ == "__main__":
    main()
