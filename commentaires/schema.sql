-- Base D1 des commentaires de La Tortue et d'Expression.
-- À appliquer avec : npx wrangler d1 execute tortue-commentaires --remote --file schema.sql

CREATE TABLE IF NOT EXISTS commentaires (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  page    TEXT    NOT NULL,                  -- « articles/le-hussard », « critiques/… », « expression/2026-12 »
  espace  TEXT    NOT NULL,                  -- « tortue » ou « expression » : qui peut modérer
  pseudo  TEXT    NOT NULL,
  texte   TEXT    NOT NULL,
  statut  TEXT    NOT NULL DEFAULT 'attente', -- attente, publie, refuse
  cree    INTEGER NOT NULL                   -- date en millisecondes
);
CREATE INDEX IF NOT EXISTS idx_commentaires_page    ON commentaires (page, statut, cree);
CREATE INDEX IF NOT EXISTS idx_commentaires_espace  ON commentaires (espace, statut, cree);

-- Limitation du spam : une empreinte (SHA-256 salée) de l'adresse IP, gardée 24 h au plus.
CREATE TABLE IF NOT EXISTS limites (
  h TEXT    NOT NULL,
  t INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_limites ON limites (h, t);
