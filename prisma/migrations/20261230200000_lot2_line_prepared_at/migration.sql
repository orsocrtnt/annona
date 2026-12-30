-- LOT2-SUITES (BOU-05, accord de Théo du 30 décembre 2026) : case « préparée » par espace de production. Heure à
-- laquelle l'espace a coché la ligne ; la commande est préparée quand toutes ses lignes le sont.
-- Ajout seul (colonne vide) : une commande déjà préparée garde son statut.
ALTER TABLE "order_lines" ADD COLUMN "prepared_at" TIMESTAMP(3);
