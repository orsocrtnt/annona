/** COLIS-1 (retour de Théo du 31 décembre 2026) : nombre de colis (BOU-04) et délai de paiement, impossibles à effacer. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseWholeNumber } from "../src/lib/format/whole-number";

test("COLIS-1 : un champ vidé ou à 0 ne redevient pas 1 pendant la saisie", () => {
  for (const text of ["", "0", "-3"]) assert.equal(parseWholeNumber(text, 50), null);
});

test("COLIS-1 : tous les entiers jusqu'au maximum sont acceptés, au-delà on reste au maximum", () => {
  for (let count = 1; count <= 50; count += 1) assert.equal(parseWholeNumber(String(count), 50), count);
  assert.equal(parseWholeNumber("51", 50), 50);
  assert.equal(parseWholeNumber("400", 365), 365);
  assert.equal(parseWholeNumber("1.5", 50), 1);
});

test("COLIS-1 : le délai avant retrait retire tout ce qui n'est pas un chiffre", () => {
  const source = readFileSync("src/features/shops/shops-content.tsx", "utf8");
  assert.doesNotMatch(source, /replace\(\/D\/g/);
});
