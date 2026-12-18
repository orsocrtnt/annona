/**
 * VITRINE-1 (demande de Théo du 18 décembre 2026) : le site vitrine et la démo sont sur le même site.
 * L'accueil (/) sert la vitrine ; « Essayer la démo » ouvre /demo et « Se connecter » /login, sans renvoyer
 * vers une autre adresse. Journée interactive : quantités du visiteur, total de production, caisses.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  VITRINE_STEPS,
  VITRINE_TRADES,
  VITRINE_TRADE_KEYS,
  clampStep,
  initialQuantities,
  nextStep,
  orderLines,
  othersOrder,
  stepQuantity,
} from "../src/features/vitrine/vitrine-data";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

test("VITRINE-1 : l'accueil sert la vitrine au lieu de renvoyer vers la connexion", () => {
  const home = read("src/app/page.tsx");
  assert.match(home, /<VitrinePage \/>/);
  assert.doesNotMatch(home, /redirect\(/);
});

test("VITRINE-1 : la démo et la connexion sont sur le même site", () => {
  const sources = [
    read("src/features/vitrine/vitrine-page.tsx"),
    read("src/features/vitrine/vitrine-day.tsx"),
    read("src/features/vitrine/vitrine-nav.tsx"),
  ].join("\n");
  assert.ok((sources.match(/href="\/demo"/g) ?? []).length >= 3, "trois boutons vers /demo (barre, accroche, fin de page)");
  assert.match(sources, /href="\/login"/);
  // Plus aucun lien vers une autre adresse (l'ancienne vitrine ouvrait annona-gray.vercel.app dans un nouvel onglet).
  assert.doesNotMatch(sources, /https?:\/\//);
  assert.doesNotMatch(sources, /target="_blank"/);
});

test("VITRINE-1 : pied de page avec les mentions légales et la confidentialité", () => {
  const page = read("src/features/vitrine/vitrine-page.tsx");
  assert.ok(page.includes('href="/mentions-legales"'));
  assert.ok(page.includes('href="/confidentialite"'));
});

test("VITRINE-1 : styles rangés sous .vitrine, aucune police externe (CSP du site)", () => {
  const css = read("src/features/vitrine/vitrine.css");
  assert.doesNotMatch(css, /fonts\.googleapis|@import/);
  const rules = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@keyframes[^{]*\{[^{}]*\{[^{}]*\}[^{}]*\{[^{}]*\}\s*\}/g, "")
    .replace(/@media[^{]*\{/g, "");
  for (const rule of rules.split("}")) {
    const selector = rule.split("{")[0]!.trim();
    if (!selector) continue;
    for (const part of selector.split(",")) {
      assert.match(part.trim(), /\.vitrine|^html:has\(\.vitrine\)/, `sélecteur hors vitrine : ${part.trim()}`);
    }
  }
});

test("VITRINE-1 : quantités du visiteur bornées et lignes vides retirées", () => {
  for (const key of VITRINE_TRADE_KEYS) {
    const start = initialQuantities(key);
    assert.equal(start.length, VITRINE_TRADES[key].products.length);
    let q = start;
    for (let i = 0; i < 400; i += 1) q = stepQuantity(q, key, 0, -1);
    assert.equal(q[0], 0);
    assert.equal(orderLines(key, q).length, start.length - 1, "la ligne à zéro disparaît");
    for (let i = 0; i < 2000; i += 1) q = stepQuantity(q, key, 0, 1);
    assert.equal(q[0], 999);
    assert.deepEqual(stepQuantity(start, key, 99, 1), start, "produit inconnu : rien ne change");
  }
  assert.deepEqual(stepQuantity(initialQuantities("boulangerie"), "boulangerie", 0, 1).slice(0, 2), [45, 6]);
});

test("VITRINE-1 : les autres clients ont toujours au moins une pièce par produit", () => {
  for (const key of VITRINE_TRADE_KEYS) {
    for (const k of [0, 1, 2]) {
      const lines = othersOrder(key, k);
      assert.equal(lines.length, VITRINE_TRADES[key].products.length);
      assert.ok(lines.every((l) => l.q >= 1));
    }
  }
});

test("VITRINE-1 : la journée avance, s'arrête aux bornes et recommence après la livraison", () => {
  assert.equal(VITRINE_STEPS.length, 6);
  assert.equal(nextStep(0), 1);
  assert.equal(nextStep(VITRINE_STEPS.length - 1), 0);
  assert.equal(clampStep(-1), 0);
  assert.equal(clampStep(99), VITRINE_STEPS.length - 1);
});
