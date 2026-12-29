import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConditionsUtilisationPage from "../src/app/cgu/page";
import ConditionsDeVentePage from "../src/app/cgv/page";
import ConfidentialitePage, { metadata as privacyMetadata } from "../src/app/confidentialite/page";
import { ERASED_MODELS, KEPT_MODELS } from "../src/domains/data-lifecycle/company-erasure.service";
import { TERMS } from "../src/domains/legal/terms";
import { LEGAL_EDITOR } from "../src/features/legal/legal-identity";
import { MentionsLegales } from "../src/features/legal/mentions-legales";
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

// Hors de Next, les pages sont compilées avec `React.createElement`.
Object.assign(globalThis, { React });
const html = (node: ReactElement) => renderToStaticMarkup(node).replace(/\u00a0/g, " ");

test("LEGAL-LIENS : aucune identité inventée ; mentions provisoires tant que le téléphone manque, et lui seul", () => {
  // Aucun SIREN/SIRET (9 ou 14 chiffres) ni numéro de téléphone écrit en dur dans une page.
  for (const file of ["src/features/legal/mentions-legales.tsx", "src/app/mentions-legales/page.tsx", "src/app/confidentialite/page.tsx"]) {
    assert.doesNotMatch(read(file), /\b\d{9}\b|\b\d{14}\b|\b0\d(?:[ .]?\d{2}){4}\b/, file);
  }
  assert.equal(LEGAL_EDITOR.siren.replace(/\s/g, ""), "952788123");
  assert.equal(LEGAL_EDITOR.name, "Carotenuto - Marchetti Orso");
  // E-mail et téléphone donnés par Orso le 29 décembre 2026.
  assert.equal(LEGAL_EDITOR.email, "contact@annona.pro");
  assert.match(LEGAL_EDITOR.phone ?? "", /^0[1-9](?:\s\d{2}){4}$/);
  const published = html(createElement(MentionsLegales));
  assert.match(published, /Téléphone<\/dt><dd>0[1-9](?:\s\d{2}){4}<\/dd>/);
  assert.doesNotMatch(published, /en cours|provisoire/i);

  const missing = html(createElement(MentionsLegales, { editor: { ...LEGAL_EDITOR, phone: null } }));
  assert.match(missing, /Version provisoire, en cours de vérification/);
  assert.match(missing, /Téléphone<\/dt><dd><em>en cours<\/em>/);
  assert.equal(missing.match(/<em>en cours<\/em>/g)!.length, 1, "seul le téléphone manque");
  assert.match(missing, /href="mailto:contact@annona\.pro"/);

  // Une seule valeur à changer : la ligne se remplit et le bandeau disparaît.
  const complete = html(createElement(MentionsLegales, { editor: { ...LEGAL_EDITOR, phone: "numéro de test" } }));
  assert.match(complete, /Téléphone<\/dt><dd>numéro de test<\/dd>/);
  assert.doesNotMatch(complete, /en cours|provisoire/i);
  assert.match(read("src/app/mentions-legales/page.tsx"), /LEGAL_EDITOR\.phone \? "" : " \(version provisoire/);
});

test("CGU-1 ENF-04 : confidentialité complète, durées lues dans le code, et chaque catégorie annoncée est vraiment supprimée", () => {
  const page = html(createElement(ConfidentialitePage));
  assert.doesNotMatch(page, /provisoire|en cours de (définition|vérification|validation)/i);
  assert.doesNotMatch(String(privacyMetadata.description), /provisoire/i);
  assert.match(page, /href="mailto:contact@annona\.pro"/);
  assert.match(page, /Essai terminé sans offre choisie : 3 mois après le dernier jour/);
  assert.ok(read("src/app/confidentialite/page.tsx").includes("${DATA_KEPT_AFTER_END_MONTHS} mois"));
  const announced = { "rubrique Support": ["supportTicket", "supportTicketMessage"], "photos d&#x27;incident": ["stop"], "journal des actions": ["auditLog"], "des particuliers": ["cakeOrder"], "livraisons": ["order", "round"] } as const;
  for (const [text, models] of Object.entries(announced)) {
    assert.ok(page.includes(text), text);
    for (const model of models) assert.ok(ERASED_MODELS.includes(model), model);
  }
  // Photos : le dossier de l'entreprise, dans l'espace de stockage où l'application les dépose.
  assert.match(read("src/lib/storage/company-files.ts"), /for \(const name of \[POD_BUCKET, PRODUCT_PHOTO_BUCKET\]\)/);
  assert.match(read("src/lib/storage/pod.ts"), /const path = `\$\{params\.companyId\}\/\$\{params\.deliveryId\}-/);
  // Ce qui reste est dit : factures et preuve d'acceptation.
  assert.ok((KEPT_MODELS as readonly string[]).includes("invoice"));
  assert.match(page, /Factures : 10 ans/);
  assert.match(page, /Preuve de l&#x27;acceptation/);
});

test("CGU-1 : CGV du 29 décembre (essai sans offre, SEPA, contact) ; CGU inchangées, leur écran ne réapparaît pas", () => {
  // Une nouvelle version des CGU obligerait tous les gérants à les accepter de nouveau.
  assert.equal(TERMS.cgu.version, "2026-12-28");
  assert.equal(TERMS.cgv.version, "2026-12-29");
  const page = html(createElement(ConditionsDeVentePage));
  assert.match(page, /Version en vigueur depuis le 29 décembre 2026/);
  assert.match(page, /Après la fin d(&#x27;|')un abonnement ou d(&#x27;|')un essai sans offre, les données sont gardées 3 mois, puis supprimées/);
  assert.match(page, /par carte bancaire ou, lorsqu(&#x27;|')il est proposé, par prélèvement SEPA/);
  assert.match(page, /href="mailto:contact@annona\.pro"/);
});

/** Empreinte du texte publié de chaque version : un mot changé demande une nouvelle version et une nouvelle ligne ici. */
const PUBLISHED_TEXTS: Record<string, string> = {
  "cgu 2026-12-28": "7a73901603b530a4",
  "cgv 2026-12-29": "7c63f77eb67f3772",
};

test("CGU-1 : un texte publié ne change pas sans nouvelle version", () => {
  for (const [name, Page] of [["cgu", ConditionsUtilisationPage], ["cgv", ConditionsDeVentePage]] as const) {
    const article = /<article[\s\S]*<\/article>/.exec(html(createElement(Page)))![0];
    const text = article.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    assert.equal(createHash("sha256").update(text).digest("hex").slice(0, 16), PUBLISHED_TEXTS[`${name} ${TERMS[name].version}`], name);
  }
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
