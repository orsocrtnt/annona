/** BOU-04 : saisie du nombre de colis d'une commande (retour de Théo du 31 décembre 2026 : impossible de mettre 6 ou 8). */
import assert from "node:assert/strict";
import test from "node:test";
import { parsePackageCount } from "../src/features/production/package-count";

test("BOU-04 : un champ vidé ne redevient pas 1 pendant la saisie", () => {
  assert.equal(parsePackageCount(""), null);
  assert.equal(parsePackageCount("0"), null);
});

test("BOU-04 : tous les nombres de 1 à 50 sont acceptés, au-delà on reste à 50", () => {
  for (let count = 1; count <= 50; count += 1) assert.equal(parsePackageCount(String(count)), count);
  assert.equal(parsePackageCount("51"), 50);
});
