#!/usr/bin/env bash
# Retrait d'Expression, le 13 décembre 2026 à 22 h (Paris) : fusionne la branche préparée
# « retrait-expression » dans main. Lancé par la tâche planifiée de l'ordinateur et, en secours,
# par GitHub Actions. Sans effet si le retrait est déjà fait. Essai à blanc : ESSAI=1.
set -euo pipefail
BRANCHE=retrait-expression
ESSAI="${ESSAI:-}"

if [ -z "$ESSAI" ] && [ "$(date -u +%Y%m%d%H%M)" -lt 202612132100 ]; then
  echo "Trop tôt : rien n'est fait."; exit 0
fi

for tentative in 1 2 3; do
  git fetch --quiet --prune origin
  if ! git rev-parse --verify --quiet "origin/$BRANCHE" >/dev/null; then
    echo "Branche $BRANCHE absente : retrait déjà fait ou annulé."; exit 0
  fi
  git merge --abort 2>/dev/null || true
  git checkout --quiet --force -B main origin/main
  git merge --quiet --no-ff --no-commit "origin/$BRANCHE" || true
  # Tout ce qui aurait été ajouté ou modifié dans expression/ entre-temps part aussi.
  git rm -r -f -q --ignore-unmatch -- expression
  git checkout "origin/$BRANCHE" -- expression/sw.js
  if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
    echo "Conflit à résoudre à la main :"; git diff --name-only --diff-filter=U; exit 1
  fi
  git commit --quiet -m "Retrait d'Expression du site"
  if [ -n "$ESSAI" ]; then
    git push --dry-run origin HEAD:main
    echo "Essai réussi : $(git diff --shortstat HEAD~1 HEAD)"; exit 0
  fi
  if git push --quiet origin HEAD:main; then
    git push --quiet origin --delete "$BRANCHE" || true
    echo "Expression retiré."; exit 0
  fi
  echo "Envoi refusé (tentative $tentative), nouvel essai."
done
exit 1
