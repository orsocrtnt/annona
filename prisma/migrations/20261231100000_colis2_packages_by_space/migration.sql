-- COLIS-2 (BOU-04, LIV-01, décision de Théo du 31 décembre 2026, Orso prévenu) : nombre de colis saisi par chaque
-- espace de production quand il marque la commande préparée. Le livreur voit le total et le détail.
-- Ajout seul (colonnes vides) : aucune commande existante n'est modifiée.
ALTER TABLE "orders" ADD COLUMN "production_packages" INTEGER,
ADD COLUMN "atelier_packages" INTEGER;
