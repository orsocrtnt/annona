-- VITRINE-ADMIN (accord de Théo du 30 décembre 2026) : compteurs par jour des visites du site et des démos.
-- Des nombres seulement : ni adresse IP, ni cookie, ni identifiant de visiteur. Ajout seul, aucune donnée modifiée.
CREATE TABLE "site_counters" (
    "day" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "site_counters_pkey" PRIMARY KEY ("day", "kind", "key")
);

-- Table réservée au serveur : aucun accès par l'API publique de Supabase.
ALTER TABLE "site_counters" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE "site_counters" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE "site_counters" FROM anon;
REVOKE ALL PRIVILEGES ON TABLE "site_counters" FROM authenticated;
