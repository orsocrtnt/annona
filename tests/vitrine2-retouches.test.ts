/**
 * VITRINE-2 (demandes de Théo du 18 décembre 2026) : depuis la démo on revient au site ; « Se connecter » mène à la
 * connexion même avec une démo ouverte ; rubrique « Nous contacter » sur la vitrine, sans adresse inventée.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

test("VITRINE-2 : le menu de la pastille de démo ramène au site après avoir rendu la démo", () => {
  const bar = read("src/features/demo/demo-bar.tsx");
  assert.match(bar, /Retour au site/);
  assert.match(bar, /onClick=\{\(\) => leave\("\/"\)\}/);
  // La démo est rendue (/api/demo/leave) avant d'aller à la destination, « Quitter » garde /demo.
  assert.match(bar, /fetch\("\/api\/demo\/leave"[\s\S]*window\.location\.assign\(destination\)/);
  assert.match(bar, /onClick=\{\(\) => leave\(\)\}/);
  assert.match(bar, /destination: "\/demo" \| "\/" = "\/demo"/);
});

test("VITRINE-2 : une session de démo n'est plus renvoyée de /login vers l'espace de démo", () => {
  const middleware = read("src/middleware.ts");
  assert.match(middleware, /demo: isDemoCompanyId\(auth\.user\.companyId\)/);
  assert.match(middleware, /if \(subject && !subject\.demo\) \{\s*const home = getHomePath\(subject\);/);
});

test("VITRINE-2 : la connexion d'un vrai compte rend d'abord la démo ouverte", () => {
  const page = read("src/app/(auth)/login/page.tsx");
  assert.match(page, /const demoActive = Boolean\(await readDemoLeaseCookie\(\)\);/);
  assert.match(page, /demoActive=\{demoActive\}/);
  const form = read("src/features/auth/auth-form.tsx");
  const submit = form.slice(form.indexOf("const submitLogin"));
  assert.ok(
    submit.indexOf("if (demoActive) await releaseDemoOnLogout(null);") < submit.indexOf('"/api/auth/login"'),
    "la démo est rendue avant l'appel de connexion",
  );
});

test("VITRINE-2 : rubrique « Nous contacter », adresse lue dans la configuration seulement", () => {
  const page = read("src/features/vitrine/vitrine-page.tsx");
  assert.match(read("src/features/vitrine/vitrine-sections.ts"), /\{ id: "contact", label: "Contact" \}/);
  assert.match(page, /<section id="contact"/);
  assert.match(page, /SUPPORT_EMAIL \?/);
  assert.match(page, /href=\{`mailto:\$\{SUPPORT_EMAIL\}`\}/);
  assert.doesNotMatch(page, /[\w.+-]+@[\w-]+\.[a-z]{2,}/i, "aucune adresse écrite en dur");
});
