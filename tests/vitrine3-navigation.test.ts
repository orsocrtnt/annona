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
  const link = launcher.indexOf("<BackToHomeLink />");
  assert.ok(link > 0, "flèche présente");
  assert.ok(link < launcher.indexOf("<h1"), "placée au-dessus du titre");
});

test("VITRINE-4 : la page de connexion a la même flèche, au-dessus du logo et du titre", () => {
  const form = read("src/features/auth/auth-form.tsx");
  const link = form.indexOf('{mode === "login" && <BackToHomeLink />}');
  assert.ok(link > 0, "flèche sur la connexion seulement (pas sur mot de passe oublié ni nouveau mot de passe)");
  assert.ok(link < form.indexOf("<BrandMark"), "au-dessus du logo");
  assert.ok(link < form.indexOf("<h1"), "au-dessus du titre");
});

test("VITRINE-4 : flèche commune vers /, masquée dans l'application mobile", () => {
  const back = read("src/features/auth/back-to-home-link.tsx");
  assert.match(back, /href="\/"/);
  assert.match(back, /<ArrowLeft/);
  assert.match(back, /Retour à l&apos;accueil/);
  assert.match(back, /useEffect\(\(\) => setNative\(isNativeApp\(\)\), \[\]\);\s*if \(native\) return null;/);
});

test("VITRINE-3 : rubriques de la barre dans l'ordre de la page", () => {
  // STRIPE-1 : rubrique « Tarifs » ajoutée entre les rôles et le contact.
  assert.deepEqual(VITRINE_SECTIONS.map((s) => s.id), ["journee", "avantages", "roles", "tarifs", "contact"]);
});

test("VITRINE-3 : rubrique en cours selon le défilement", () => {
  const line = 100;
  assert.equal(activeVitrineSection([600, 1800, 2900, 3800], line, false), null, "accroche : rien de grisé");
  assert.equal(activeVitrineSection([90, 1300, 2400, 3300], line, false), "journee");
  assert.equal(activeVitrineSection([-900, 40, 1100, 2000], line, false), "avantages");
  assert.equal(activeVitrineSection([-2000, -900, 100, 900], line, false), "roles", "le haut pile sur la ligne compte");
  assert.equal(activeVitrineSection([-4000, -3000, -2000, -900, 300], line, true), "contact", "bas de page : dernière rubrique");
  assert.equal(activeVitrineSection([-4000, -3000, -2000, 60, 900], line, false), "tarifs");
  assert.equal(activeVitrineSection([Infinity, Infinity, Infinity, Infinity, Infinity], line, false), null, "rubriques absentes");
});

test("VITRINE-3 : la rubrique en cours est grisée comme au survol", () => {
  const nav = read("src/features/vitrine/vitrine-nav.tsx");
  // VITRINE-6 : sur l'accueil seulement ; sur /tarifs, « Tarifs » est grisée comme page en cours.
  assert.match(nav, /aria-current=\{home \? \(active === id \? "location" : undefined\) : id === "tarifs" \? "page" : undefined\}/);
  const css = read("src/features/vitrine/vitrine.css");
  assert.match(css, /\.vitrine \.topnav a\.link\[aria-current="location"\], \.vitrine \.topnav a\.link\[aria-current="page"\] \{ background: var\(--mist\);/);
});
