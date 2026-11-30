-- AUDIT-MVP (I4, 30 novembre 2026) : taux de TVA et nom du produit figés sur la ligne au verrouillage (RG-05),
-- comme le prix. Une correction du taux ou un renommage en cours de mois ne change plus les livraisons déjà faites.
-- Ajouts seulement (colonnes vides) : les lignes déjà verrouillées gardent la lecture du produit à la facturation.
ALTER TABLE "order_lines" ADD COLUMN "vat_rate_frozen_basis_points" INTEGER;
ALTER TABLE "order_lines" ADD COLUMN "product_name_frozen" TEXT;
