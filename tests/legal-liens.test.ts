import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TERMS } from "../src/domains/legal/terms";
import { LEGAL_EDITOR } from "../src/features/legal/legal-identity";
import { THEME_SCOPED_PATH_PREFIXES } from "../src/lib/theme";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), "utf8");

const TERMS_PAGES = ["src/app/cgu/page.tsx", "src/app/cgv/page.tsx"];
const LEGAL_HREFS = ['href="/mentions-legales"', 'href="/confidentialite"'];

test("LEGAL-LIENS : les deux pages légales existent et suivent le thème", () => {
  for (const page of ["src/app/mentions-legales/page.tsx", "src/app/confidentialite/page.tsx"]) {
    assert.ok(existsSync(fileURLToPath(new URL(page, root))), page);
  }
  assert.ok(THEME_SCOPED_PATH_PREFIXES.includes("/mentions-legales" as never));
  assert.ok(THEME_SCOPED_PATH_PREFIXES.includes("/confidentialite" as never));
});

test("LEGAL-LIENS : chaque pied de page public mène aux mentions légales et à la confidentialité", () => {
  // Pages légales (LegalDocument) ; connexions (AuthShell).
  for (const file of ["src/features/legal/legal-document.tsx", "src/features/auth/auth-shell.tsx"]) {
    const source = read(file);
    for (const href of LEGAL_HREFS) assert.ok(source.includes(href), `${file} : ${href}`);
  }
});

test("LEGAL-LIENS : contenu provisoire signalé, aucune identité inventée", () => {
  const shell = read("src/features/legal/legal-document.tsx");
  assert.match(shell, /Version provisoire, en cours de vérification/);
  const mentions = read("src/app/mentions-legales/page.tsx");
  const privacy = read("src/app/confidentialite/page.tsx");
  for (const source of [mentions, privacy]) {
    assert.ok(source.includes("<LegalDocument"), "bandeau provisoire via LegalDocument");
    // Aucun SIREN/SIRET (9 ou 14 chiffres) ni numéro de téléphone publié tant que LEGAL-1 est ouverte.
    assert.doesNotMatch(source, /\b\d{9}\b|\b\d{14}\b|\b0\d(?:[ .]?\d{2}){4}\b/);
  }
  // CGU-1 : SIREN confirmé par Orso le 28 décembre 2026 ; téléphone et e-mail encore à fournir.
  assert.equal(LEGAL_EDITOR.siren.replace(/\s/g, ""), "952788123");
  assert.equal(LEGAL_EDITOR.name, "Carotenuto - Marchetti Orso");
  assert.match(mentions, /\["Immatriculation \(SIREN\)", LEGAL_EDITOR\.siren\]/);
  assert.match(mentions, /\["Téléphone", pending\]/);
  assert.match(mentions, /\["E-mail", pending\]/);
  assert.match(privacy, /En cours de définition/);
});

test("CGU-1 : CGU et CGV publiées avec leur version, reliées au site, règles lues dans le code", () => {
  for (const page of TERMS_PAGES) {
    const source = read(page);
    const name = page.includes("cgv") ? "cgv" : "cgu";
    assert.ok(source.includes(`terms={TERMS.${name}}`), `${page} : état lu dans domains/legal/terms.ts`);
    assert.equal(TERMS[name].draft, false, `${name} : relues et validées par Orso le 28 décembre 2026`);
    assert.match(TERMS[name].version, /^\d{4}-\d{2}-\d{2}$/);
  }
  for (const file of ["src/features/legal/legal-document.tsx", "src/features/vitrine/vitrine-page.tsx"]) {
    for (const href of ['href="/cgu"', 'href="/cgv"']) assert.ok(read(file).includes(href), `${file} : ${href}`);
  }
  for (const path of ["/cgu", "/cgv"]) assert.ok(THEME_SCOPED_PATH_PREFIXES.includes(path as never), path);
  const terms = read("src/app/cgv/page.tsx");
  for (const rule of ["TRIAL_DAYS", "DATA_KEPT_AFTER_END_MONTHS", "VAT_EXEMPTION_NOTE", "PLAN_ONBOARDING_FEE", "PLAN_TIER_INFO"]) {
    assert.ok(terms.includes(`{${rule}`), `CGV : ${rule} vient du code`);
  }
});
