/**
 * VITRINE-3 (demandes de Théo du 18 décembre 2026) : flèche de retour à l'accueil sur l'écran de choix des comptes de
 * la démo ; dans la barre du haut de la vitrine, la rubrique où l'on se trouve est grisée.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { activeVitrineSection, VITRINE_SECTIONS } from "../src/features/vitrine/vitrine-sections";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

test("VITRINE-3 : l'écran de choix des comptes de la démo a une flèche vers l'accueil", () => {
  const launcher = read("src/features/demo/demo-launcher.tsx");
  const link = launcher.indexOf('href="/"');
  assert.ok(link > 0, "lien vers /");
  assert.ok(link < launcher.indexOf("<h1"), "placé au-dessus du titre");
  assert.match(launcher, /<ArrowLeft/);
  assert.match(launcher, /Retour à l&apos;accueil/);
});

test("VITRINE-3 : rubriques de la barre dans l'ordre de la page", () => {
  assert.deepEqual(VITRINE_SECTIONS.map((s) => s.id), ["journee", "avantages", "roles", "contact"]);
});

test("VITRINE-3 : rubrique en cours selon le défilement", () => {
  const line = 100;
  assert.equal(activeVitrineSection([600, 1800, 2900, 3800], line, false), null, "accroche : rien de grisé");
  assert.equal(activeVitrineSection([90, 1300, 2400, 3300], line, false), "journee");
  assert.equal(activeVitrineSection([-900, 40, 1100, 2000], line, false), "avantages");
  assert.equal(activeVitrineSection([-2000, -900, 100, 900], line, false), "roles", "le haut pile sur la ligne compte");
  assert.equal(activeVitrineSection([-3000, -2000, -900, 300], line, true), "contact", "bas de page : dernière rubrique");
  assert.equal(activeVitrineSection([Infinity, Infinity, Infinity, Infinity], line, false), null, "rubriques absentes");
});

test("VITRINE-3 : la rubrique en cours est grisée comme au survol", () => {
  const nav = read("src/features/vitrine/vitrine-nav.tsx");
  assert.match(nav, /aria-current=\{active === id \? "location" : undefined\}/);
  const css = read("src/features/vitrine/vitrine.css");
  assert.match(css, /\.vitrine \.topnav a\.link\[aria-current="location"\] \{ background: var\(--mist\);/);
});
