"""Publie les articles et critiques « à venir » dont la date est atteinte.

Déplace articles-data-avenir/<slug>.json vers articles-data/<slug>.json, et
critiques-data-avenir/<slug>.json vers critiques-data/<slug>.json, lorsque la
date (champ « date ») est aujourd'hui ou passée (UTC). Les articles reçoivent
en plus le champ « publie_le ». La génération des pages est faite ensuite par
scripts/generer_articles.py.

Usage (depuis la racine du dépôt) :  python scripts/promouvoir_articles.py
"""

import json
from datetime import datetime, timezone
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
# (dossier « à venir », dossier publié, libellé, renseigner « publie_le »)
DOSSIERS = (
    (ROOT_DIR / "articles-data-avenir", ROOT_DIR / "articles-data", "article", True),
    (ROOT_DIR / "critiques-data-avenir", ROOT_DIR / "critiques-data", "critique", False),
    (ROOT_DIR / "vulgarisations-data-avenir", ROOT_DIR / "vulgarisations-data", "vulgarisation", True),
)


def promouvoir(avenir_dir: Path, publie_dir: Path, libelle: str, avec_publie_le: bool,
               maintenant: datetime) -> int:
    if not avenir_dir.exists():
        return 0

    aujourdhui = maintenant.date().isoformat()
    promus = 0
    for source in sorted(avenir_dir.glob("*.json")):
        with source.open(encoding="utf-8") as fichier:
            data = json.load(fichier)
        date_element = str(data.get("date", ""))
        if not date_element or date_element > aujourdhui:
            continue

        cible = publie_dir / source.name
        if cible.exists():
            print(f"Avertissement : {cible.name} existe déjà dans {publie_dir.name}/ ; {source.name} laissé en place.")
            continue

        if avec_publie_le:
            data["publie_le"] = maintenant.strftime("%Y-%m-%dT%H:%M:%S.000Z")
        publie_dir.mkdir(exist_ok=True)
        with cible.open("w", encoding="utf-8", newline="\n") as fichier:
            json.dump(data, fichier, ensure_ascii=False, indent=2)
            fichier.write("\n")
        source.unlink()
        promus += 1
        print(f"Promu ({libelle}) : {source.stem} (date {date_element})")
    return promus


def main() -> None:
    maintenant = datetime.now(timezone.utc)
    promus = sum(promouvoir(*dossier, maintenant) for dossier in DOSSIERS)
    print(f"{promus} élément(s) promu(s)." if promus else "Rien à promouvoir aujourd’hui.")


if __name__ == "__main__":
    main()
