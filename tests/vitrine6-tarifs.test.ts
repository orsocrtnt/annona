/**
 * VITRINE-6 (demande de Théo du 22 décembre 2026) : l'accueil ne montre plus le configurateur des tarifs d'un coup.
 * Un aperçu (trois paliers, prix de départ, « Composer mon offre ») est placé après la démo ; le configurateur complet
 * (STRIPE-1, PLA-02) est sur la page publique /tarifs, avec la même barre et le même pied de page.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PLAN_TIERS, readPlanChoice } from "../src/domains/company/plan";
import { THEME_SCOPED_PATH_PREFIXES } from "../src/lib/theme";
import { VITRINE_SECTIONS, vitrineNavHref } from "../src/features/vitrine/vitrine-sections";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

test("VITRINE-6 : l'accueil montre l'aperçu, plus le configurateur", () => {
  const page = read("src/features/vitrine/vitrine-page.tsx");
  assert.match(page, /<VitrinePricingTeaser \/>/);
  assert.doesNotMatch(page, /<VitrinePricing\b(?!Teaser)/, "configurateur absent de l'accueil");
});

test("VITRINE-6 : ordre de l'accueil, démo et « Dans / Hors d'Annona » avant les tarifs, contact à la fin", () => {
  const page = read("src/features/vitrine/vitrine-page.tsx");
  const at = (needle: string) => {
    const index = page.indexOf(needle);
    assert.ok(index > 0, `${needle} présent`);
    return index;
  };
  const order = [
    at("<VitrineHeroAndDay />"),
    at('id="avantages"'),
    at('id="roles"'),
    at('className="wrap cta"'),
    at('className="scope"'),
    at("<VitrinePricingTeaser />"),
    at("<VitrineContact />"),
  ];
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("VITRINE-6 : l'aperçu garde l'ancre « Tarifs » et mène à /tarifs, palier par palier", () => {
  const teaser = read("src/features/vitrine/vitrine-pricing-teaser.tsx");
  assert.match(teaser, /<section id="tarifs"/, "la rubrique « Tarifs » de la barre tombe sur l'aperçu");
  assert.match(teaser, /href="\/tarifs">Composer mon offre</);
  assert.match(teaser, /href=\{`\/tarifs\?\$\{planChoiceToSearch\(\{ tier, options: \[\] \}\)\}`\}/);
  assert.match(teaser, /PLAN_PRICES\.base\[tier\]/, "prix de départ = socle, lu dans la grille");
  assert.match(teaser, /href="#contact"/);
  assert.match(teaser, /offerte avec un engagement d&apos;un an/);
  // Le lien d'un palier est bien relu par /tarifs.
  for (const tier of PLAN_TIERS) {
    assert.deepEqual(readPlanChoice(new URLSearchParams(`palier=${tier}`)), { tier, options: [] });
  }
});

test("VITRINE-6 : /tarifs sert le configurateur, réglé par l'adresse, puis le contact", () => {
  const route = read("src/app/tarifs/page.tsx");
  assert.match(route, /readPlanChoice\(/);
  assert.match(route, /<VitrineTarifsPage initial=\{initial\} \/>/);
  assert.doesNotMatch(route, /redirect\(/);
  const page = read("src/features/vitrine/vitrine-tarifs-page.tsx");
  assert.match(page, /<VitrineShell>/);
  assert.ok(page.indexOf("<VitrinePricing initial={initial} />") < page.indexOf("<VitrineContact />"));
  const pricing = read("src/features/vitrine/vitrine-pricing.tsx");
  assert.match(pricing, /<h1 id="tarifs-titre">/, "titre de la page");
  assert.match(pricing, /useState<PlanTier>\(initial\?\.tier \?\? "start"\)/);
  assert.match(pricing, /href="\/#tarifs"/, "retour à l'accueil, sur l'aperçu");
  // Page publique : hors du middleware (aucune session demandée) et dans le thème du site public.
  assert.doesNotMatch(read("src/middleware.ts"), /"\/tarifs/);
  assert.ok(THEME_SCOPED_PATH_PREFIXES.includes("/tarifs" as never));
});

test("VITRINE-6 : liens de la barre sur l'accueil et sur /tarifs", () => {
  assert.deepEqual(VITRINE_SECTIONS.map(({ id }) => vitrineNavHref(id, true)), ["#journee", "#avantages", "#roles", "#tarifs", "#contact"]);
  assert.deepEqual(VITRINE_SECTIONS.map(({ id }) => vitrineNavHref(id, false)), ["/#journee", "/#avantages", "/#roles", "/tarifs", "#contact"]);
  const shell = read("src/features/vitrine/vitrine-page.tsx");
  assert.match(shell, /href=\{home \? "#haut" : "\/"\}/, "le logo ramène à l'accueil depuis /tarifs");
  assert.match(shell, /<VitrineNav home=\{home\} \/>/);
});
