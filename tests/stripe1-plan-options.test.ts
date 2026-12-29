/**
 * STRIPE-1 (PLA-04, PLA-05) — offre d'un fournisseur : grille tarifaire, valeur par défaut (tout actif),
 * `hasOption` / `assertOption`, blocage serveur de chaque option (403 coupée, accès ouvert sinon), table des
 * permissions et des pages, enregistrement de l'offre par le super-administrateur.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import {
  DEFAULT_COMPANY_PLAN,
  PLAN_OPTION_INFO,
  PLAN_OPTION_KEYS,
  PLAN_PRICES,
  PLAN_TIERS,
  PURCHASABLE_OPTION_KEYS,
  allOptions,
  assertOption,
  companyPlanView,
  fullPlanTotal,
  hasOption,
  parseStripeLookupKey,
  planChoiceToSearch,
  planMonthlyTotal,
  readCompanyPlan,
  readPlanChoice,
  stripeLookupKey,
  tierForClients,
  type PlanOptionKey,
} from "../src/domains/company/plan";
import { assertCompanyOption, getCompanyPlan, saveCompanyPlan, type CompanyPlanDb } from "../src/domains/company/company-plan.service";
import { PERMISSION_OPTIONS, optionDenial, optionForPage, pageLockedOption } from "../src/lib/permissions/plan-access";
import { resolveApiError } from "../src/lib/api/route-handler";
import type { PermissionSlug } from "../src/lib/permissions/rbac";
import { createMemoryDb } from "./helpers/memory-db";

const off = (key: PlanOptionKey) => ({ plan: { tier: "start", options: { ...allOptions(true), [key]: false } } });
const SRC = join(process.cwd(), "src");
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function files(dir: string, keep: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, keep));
    else if (keep(path)) out.push(path);
  }
  return out;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error
  );
}

// ---------------------------------------------------------------------------
// Grille tarifaire (« Annona - Grille tarifaire », 18 décembre 2026)
// ---------------------------------------------------------------------------

test("STRIPE-1 grille : prix du socle et des options par palier, totaux « Tout compris » 243 / 453 / 663 €", () => {
  assert.deepEqual(PLAN_PRICES.base, { start: 79, growth: 149, established: 219 });
  assert.deepEqual(PLAN_PRICES.autoRounds, { start: 19, growth: 29, established: 39 });
  assert.deepEqual(PLAN_PRICES.liveTracking, { start: 39, growth: 69, established: 99 });
  assert.deepEqual(PLAN_PRICES.customerNotices, { start: 29, growth: 49, established: 79 });
  assert.deepEqual(PLAN_PRICES.einvoicing, { start: 59, growth: 129, established: 189 });
  assert.deepEqual(PLAN_PRICES.paymentReminders, { start: 9, growth: 9, established: 9 });
  assert.deepEqual(PLAN_PRICES.shops, { start: 9, growth: 19, established: 29 });
  assert.deepEqual(PLAN_TIERS.map(fullPlanTotal), [243, 453, 663]);
  assert.equal(planMonthlyTotal("growth", []), 149, "le socle est toujours compris");
  assert.equal(planMonthlyTotal("growth", ["autoRounds", "autoRounds"]), 178, "une option comptée une fois");
  assert.equal(planMonthlyTotal("start", { liveTracking: true, shops: false }), 118);
  assert.deepEqual([0, 100, 101, 200, 300, 301].map(tierForClients), ["start", "start", "growth", "growth", "established", null]);
});

test("STRIPE-1 grille : la facture électronique transmise existe mais ne s'achète pas encore", () => {
  assert.equal(PLAN_OPTION_INFO.einvoicing.available, false);
  assert.deepEqual([...PURCHASABLE_OPTION_KEYS], PLAN_OPTION_KEYS.filter((key) => key !== "einvoicing"));
  assert.deepEqual(readPlanChoice(new URLSearchParams("palier=growth&options=autoRounds,einvoicing,inconnue,autoRounds")), { tier: "growth", options: ["autoRounds"] });
  assert.equal(readPlanChoice(new URLSearchParams("palier=enorme")), null);
  const search = planChoiceToSearch({ tier: "established", options: ["liveTracking", "shops"] });
  assert.deepEqual(readPlanChoice(new URLSearchParams(search)), { tier: "established", options: ["liveTracking", "shops"] });
});

test("STRIPE-1 Stripe : une clé de recherche par morceau et par palier, relue sans ambiguïté", () => {
  for (const tier of PLAN_TIERS) {
    for (const piece of ["base", ...PLAN_OPTION_KEYS] as const) {
      assert.deepEqual(parseStripeLookupKey(stripeLookupKey(piece, tier)), { piece, tier });
    }
  }
  assert.equal(parseStripeLookupKey("annona_base_enorme"), null);
  assert.equal(parseStripeLookupKey("annona_inconnue_start"), null);
  assert.equal(parseStripeLookupKey(null), null);
});

// ---------------------------------------------------------------------------
// hasOption / assertOption et valeur par défaut (PLA-04)
// ---------------------------------------------------------------------------

test("STRIPE-1 PLA-04 : sans offre enregistrée (fournisseurs existants, démo, tests), toutes les options sont actives", () => {
  for (const settings of [undefined, null, {}, { units: ["kg"] }, { plan: null }, { plan: { tier: "rien" } }, { plan: "abc" }]) {
    assert.deepEqual(readCompanyPlan(settings).options, allOptions(true), JSON.stringify(settings));
    for (const key of PLAN_OPTION_KEYS) assert.equal(hasOption({ settings }, key), true);
  }
  assert.equal(hasOption(null, "shops"), true);
  assert.equal(DEFAULT_COMPANY_PLAN.billing.source, "default");
  assert.deepEqual(companyPlanView(DEFAULT_COMPANY_PLAN).hasSubscription, false);
});

test("STRIPE-1 PLA-04 : assertOption renvoie une erreur 403 explicite pour chaque option coupée", () => {
  for (const key of PLAN_OPTION_KEYS) {
    const company = { settings: off(key) };
    assert.equal(hasOption(company, key), false);
    assert.doesNotThrow(() => assertOption({ settings: {} }, key));
    let thrown: unknown = null;
    try {
      assertOption(company, key);
    } catch (error) {
      thrown = error;
    }
    assert.deepEqual(resolveApiError(thrown), {
      status: 403,
      message: `Option non incluse dans votre abonnement : ${PLAN_OPTION_INFO[key].label}.`,
      code: "OPTION_NOT_INCLUDED",
      details: { option: key },
    });
    // Les autres options restent ouvertes.
    for (const other of PLAN_OPTION_KEYS.filter((candidate) => candidate !== key)) assert.equal(hasOption(company, other), true);
  }
});

test("STRIPE-1 PLA-04 : blocage serveur de chaque option lu en base (403 coupée, accès ouvert sinon), entreprise par entreprise", async () => {
  for (const key of PLAN_OPTION_KEYS) {
    const db = createMemoryDb({ company: [{ id: "A", settings: off(key) }, { id: "B", settings: {} }], auditLog: [] }) as unknown as CompanyPlanDb;
    const error = await rejection(assertCompanyOption("A", key, db));
    assert.equal(resolveApiError(error).status, 403, key);
    assert.equal(resolveApiError(error).code, "OPTION_NOT_INCLUDED");
    assert.equal(await rejection(assertCompanyOption("B", key, db)), null, `${key} ouverte pour B`);
  }
  const db = createMemoryDb({ company: [], auditLog: [] }) as unknown as CompanyPlanDb;
  assert.equal(resolveApiError(await rejection(assertCompanyOption("X", "shops", db))).status, 404);
});

// ---------------------------------------------------------------------------
// Gardes des routes : permissions et pages qui dépendent d'une option
// ---------------------------------------------------------------------------

test("STRIPE-1 PLA-04 : les gardes refusent (403) une permission dont l'option est coupée, et laissent passer sinon", () => {
  for (const [permission, option] of Object.entries(PERMISSION_OPTIONS) as Array<[PermissionSlug, PlanOptionKey]>) {
    const denial = optionDenial({ settings: off(option) }, permission);
    assert.equal(denial?.status, 403, permission);
    assert.equal(denial?.body.code, "OPTION_NOT_INCLUDED");
    assert.deepEqual(denial?.body.details, { option });
    assert.equal(optionDenial({ settings: {} }, permission), null);
  }
  assert.equal(optionDenial({ settings: off("shops") }, "orders:read" as PermissionSlug), null, "permission du socle");
  // Les trois gardes de l'entreprise appliquent la table.
  const guards = read("src/lib/api/tenant-auth.ts");
  for (const name of ["requireCompanyAdmin", "requireCompanyRole", "requireCompanyMember"]) {
    const body = guards.slice(guards.indexOf(`export async function ${name}(`));
    const end = body.indexOf("\n}\n");
    assert.match(body.slice(0, end), /planGuard\(user, permission\)/, name);
  }
});

test("STRIPE-1 PLA-04 : les permissions d'une option ne servent qu'aux routes de cette option", () => {
  const routes = files(join(SRC, "app", "api"), (path) => path.endsWith("route.ts"));
  const allowed: Record<PlanOptionKey, RegExp> = {
    shops: /^app\/api\/(shop|shops|shipments|stock)\//,
    liveTracking: /^app\/api\/tracking\//,
    autoRounds: /^$/,
    customerNotices: /^$/,
    einvoicing: /^$/,
    paymentReminders: /^$/,
  };
  for (const path of routes) {
    const source = readFileSync(path, "utf8");
    const rel = relative(SRC, path).split("\\").join("/");
    for (const [permission, option] of Object.entries(PERMISSION_OPTIONS) as Array<[string, PlanOptionKey]>) {
      if (source.includes(`"${permission}"`)) assert.match(rel, allowed[option], `${rel} utilise ${permission}`);
    }
  }
  // Routes protégées une à une (garde sans permission d'option).
  assert.match(read("src/app/api/driver/location/route.ts"), /assertOption\(auth\.context\.user\.company, "liveTracking"\)/);
  assert.match(read("src/app/api/invoices/[id]/remind/route.ts"), /assertOption\(guard\.actor\.user\.company, "paymentReminders"\)/);
  assert.match(read("src/domains/round/round-admin.service.ts"), /assertOption\(company, "autoRounds"\)/);
});

test("STRIPE-1 PLA-04 : pages d'une option marquées dans le menu et remplacées par « Option non incluse »", () => {
  assert.equal(optionForPage("/dashboard/tracking"), "liveTracking");
  assert.equal(optionForPage("/shop/closing?date=2026-12-21"), "shops");
  assert.equal(optionForPage("/shopping"), null, "préfixe comparé segment par segment");
  assert.equal(optionForPage("/dashboard/orders"), null);
  assert.equal(pageLockedOption("/bakery/shipments", { settings: off("shops") }), "shops");
  assert.equal(pageLockedOption("/bakery", { settings: off("shops") }), null, "la production reste ouverte");
  assert.equal(pageLockedOption("/dashboard/tracking", { settings: {} }), null);
  const layout = read("src/app/(back-office)/layout.tsx");
  assert.match(layout, /lockedOption \? <OptionLocked option=\{lockedOption\} \/> : children/);
});

// ---------------------------------------------------------------------------
// Enregistrement de l'offre (super-administrateur, webhook)
// ---------------------------------------------------------------------------

test("STRIPE-1 PLA-02 : le super-administrateur ouvre ou ferme une option ; les autres réglages sont gardés et l'action est tracée", async () => {
  const updatedAt = new Date("2026-12-01T00:00:00Z");
  const tables = { company: [{ id: "A", settings: { units: ["kg"], spaceNames: { production: "Labo", atelier: "Atelier" } }, updatedAt }], auditLog: [] as Array<Record<string, unknown>> };
  const db = createMemoryDb(tables) as unknown as CompanyPlanDb;
  const saved = await saveCompanyPlan("A", { tier: "growth", options: { liveTracking: false } }, { userId: "super", source: "manual" }, db, new Date("2026-12-21T10:00:00Z"));
  assert.equal(saved.tier, "growth");
  assert.equal(saved.options.liveTracking, false);
  assert.equal(saved.options.shops, true);
  assert.equal(saved.billing.source, "manual");
  const settings = tables.company[0]!.settings as Record<string, unknown>;
  assert.deepEqual(settings.units, ["kg"]);
  assert.deepEqual((await getCompanyPlan("A", db)).options, { ...allOptions(true), liveTracking: false });
  assert.equal(tables.auditLog.length, 1);
  assert.equal(tables.auditLog[0]!.entityType, "CompanyPlan");
  assert.equal(resolveApiError(await rejection(assertCompanyOption("A", "liveTracking", db))).status, 403);
  // Forme refusée : rien n'est écrit.
  await assert.rejects(saveCompanyPlan("A", { tier: "enorme" as never }, { userId: "super", source: "manual" }, db));
  assert.equal(tables.auditLog.length, 1);
});

test("STRIPE-1 PLA-05 : une offre payée par Stripe reste « stripe » quand le super-administrateur la retouche", async () => {
  const tables = {
    company: [{ id: "A", settings: { plan: { tier: "start", options: allOptions(false), billing: { source: "stripe", stripeSubscriptionId: "sub_1" } } }, updatedAt: new Date(0) }],
    auditLog: [],
  };
  const db = createMemoryDb(tables) as unknown as CompanyPlanDb;
  const saved = await saveCompanyPlan("A", { options: { shops: true } }, { userId: "super", source: "manual" }, db);
  assert.equal(saved.billing.source, "stripe");
  assert.equal(saved.billing.stripeSubscriptionId, "sub_1");
  assert.equal(saved.options.shops, true);
  assert.equal(saved.options.autoRounds, false);
});

// ---------------------------------------------------------------------------
// Étape 2 : tarifs de la vitrine
// ---------------------------------------------------------------------------

test("STRIPE-1 vitrine : prix lus dans le module de la grille, affichés sans TVA, jamais les coûts ni les marges", () => {
  const pricing = read("src/features/vitrine/vitrine-pricing.tsx");
  assert.match(pricing, /from "@\/domains\/company\/plan"/);
  // Franchise de TVA (23 décembre 2026) : ni « HT » ni « hors taxes » écrits en dur, le régime vient de `subscription-vat.ts`.
  for (const path of [
    "src/features/vitrine/vitrine-pricing.tsx", "src/features/vitrine/vitrine-pricing-teaser.tsx", "src/app/tarifs/page.tsx",
    "src/features/plan/subscription-content.tsx", "src/features/plan/plan-choice-recap.tsx", "src/features/admin/company/company-plan-card.tsx",
  ]) {
    assert.match(read(path), /subscriptionVatWording\(\)/, path);
    assert.doesNotMatch(read(path), /\bHT\b|hors taxes|TVA 20/, path);
  }
  assert.doesNotMatch(read("src/lib/i18n/fr.ts").match(/\n  plan: \{[\s\S]*?\n  \},/)![0], /\bHT\b|hors taxes/);
  assert.match(pricing, /href=\{`\/inscription\?\$\{search\}`\}/, "« Démarrer » mène à l'inscription avec le choix");
  assert.match(pricing, /href="#contact"/, "au-delà de 300 clients : nous contacter");
  assert.match(pricing, /offerte avec un engagement d&apos;un an/);
  assert.match(pricing, /role="switch"/);
  // Aucun prix écrit en dur hors du module : pas de nombre suivi de « € » dans les écrans.
  const screens = [
    "src/features/vitrine/vitrine-pricing.tsx",
    "src/features/vitrine/vitrine-page.tsx",
    "src/features/vitrine/vitrine-pricing-teaser.tsx",
    "src/features/vitrine/vitrine-tarifs-page.tsx",
    "src/features/plan/subscription-content.tsx",
    "src/features/plan/plan-choice-recap.tsx",
    "src/features/admin/company/company-plan-card.tsx",
  ];
  for (const path of screens) assert.doesNotMatch(read(path), /\b\d{2,3}\s?€/, `${path} : prix écrit en dur`);
  // Les coûts et les marges de la grille sont internes.
  const publicFiles = [...files(join(SRC, "features", "vitrine"), () => true), join(SRC, "domains", "company", "plan.ts"), join(SRC, "features", "plan", "subscription-content.tsx")];
  for (const path of publicFiles) {
    const text = readFileSync(path, "utf8").toLowerCase();
    for (const word of ["marge", "coût annona", "cout annona", "marge brute"]) {
      // plan.ts explique qu'il ne contient pas les coûts : seule cette mention est permise.
      const occurrences = text.split(word).length - 1;
      const allowed = path.endsWith("plan.ts") && word === "marge" ? 1 : 0;
      assert.ok(occurrences <= allowed, `${relative(SRC, path)} mentionne « ${word} »`);
    }
  }
  assert.ok(read("src/features/vitrine/vitrine-sections.ts").includes('{ id: "tarifs", label: "Tarifs" }'));
});

test("STRIPE-1 : carte « Offre » du super-admin, libellé du palier affiché en entier (recette du 23 décembre)", () => {
  const card = readFileSync(new URL("../src/features/admin/company/company-plan-card.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(card, /SelectTrigger aria-label=\{t\.tier\} className="w-64"/, "plus de largeur fixe qui coupe le libellé");
  assert.match(card, /\[&>span\]:line-clamp-none/, "retour à la ligne permis sur téléphone");
});
