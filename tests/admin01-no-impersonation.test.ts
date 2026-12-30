import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const surfaces = [
  "src/app/api/admin",
  "src/app/(back-office)/admin",
  "src/features/admin",
  "src/domains/admin",
];
const markers = [
  /impersonat/i,
  /masquerad/i,
  /loginAs/i,
  /signInAs/i,
  /actAs/i,
  /assumeRole/i,
  /switchUser/i,
  /switchCompany/i,
];
const sessionWrites = [
  /createSession/i,
  /setSession/i,
  /signIn\s*\(/i,
  /signInWith/i,
  /generateLink/i,
  /auth\.admin/i,
  /cookies\s*\(\s*\)\s*\.set/,
  /exchangeCode/i,
  /updateUserById/i,
];

function filesUnder(root: string) {
  return readdirSync(root, { recursive: true })
    .map((entry) => entry.toString().split("\\").join("/"))
    .filter((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"))
    .map((entry) => join(root, entry).split("\\").join("/"))
    .sort();
}

// Exceptions : écritures de la plateforme, jamais des données d'une entreprise cliente (sauf COMPANY_DATA_WRITES).
const PLATFORM_WRITES: Record<string, string[]> = {
  // Couper / rétablir l'accès d'un compte ou d'une entreprise (demande du propriétaire, 5 novembre 2026).
  "src/app/api/admin/users/[id]/access/route.ts": ["POST"],
  "src/app/api/admin/companies/[id]/access/route.ts": ["POST"],
  // ADM-1 (PLA-02) : créer une entreprise avec son premier administrateur, puis la configurer.
  "src/app/api/admin/companies/create/route.ts": ["POST"],
  "src/app/api/admin/companies/[id]/config/route.ts": ["GET", "PATCH"],
  // STRIPE-1 (PLA-02, PLA-04) : palier et options de l'entreprise (geste commercial, client sur devis, essai).
  "src/app/api/admin/companies/[id]/plan/route.ts": ["GET", "PATCH"],
  // DEMO-1 : « Tout déconnecter » rend les environnements de démo (boulangeries fictives, aucun client).
  "src/app/api/admin/demos/reset/route.ts": ["POST"],
  "src/app/api/admin/companies/[id]/shops/route.ts": ["GET", "POST"],
};

// LOT2-SUITES (PLA-02) : seule écriture dans les données d'une entreprise. Le tableau des droits du lot 2 donne au
// super-administrateur la création d'un point de vente ; elle est journalisée dans l'entreprise, sous son compte.
const COMPANY_DATA_WRITES = new Set(["src/app/api/admin/companies/[id]/shops/route.ts"]);

test("ADMIN-1 impersonation : les routes plateforme n'exportent que GET, hors coupure d'accès", () => {
  const routes = filesUnder("src/app/api/admin").filter((file) => file.endsWith("route.ts"));
  assert.deepEqual(routes, [
    "src/app/api/admin/companies/[id]/access/route.ts",
    "src/app/api/admin/companies/[id]/config/route.ts",
    "src/app/api/admin/companies/[id]/plan/route.ts",
    "src/app/api/admin/companies/[id]/route.ts",
    "src/app/api/admin/companies/[id]/shops/route.ts",
    "src/app/api/admin/companies/[id]/stock/route.ts",
    "src/app/api/admin/companies/create/route.ts",
    "src/app/api/admin/companies/route.ts",
    "src/app/api/admin/demos/reset/route.ts",
    "src/app/api/admin/demos/route.ts",
    "src/app/api/admin/home/route.ts",
    "src/app/api/admin/operation-jobs/route.ts",
    "src/app/api/admin/overview/route.ts",
    "src/app/api/admin/search/route.ts",
    "src/app/api/admin/service-health/route.ts",
    "src/app/api/admin/subscriptions/route.ts",
    "src/app/api/admin/support-tickets/route.ts",
    "src/app/api/admin/users/[id]/access/route.ts",
    "src/app/api/admin/users/route.ts",
  ]);
  for (const file of routes) {
    const source = readFileSync(file, "utf8");
    const methods = [...source.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PATCH|PUT|DELETE)\b/g)].map((match) => match[1]);
    assert.deepEqual(methods, PLATFORM_WRITES[file] ?? ["GET"], file);
    if (COMPANY_DATA_WRITES.has(file)) assert.match(source, /userId: auth\.context\.user\.id/, `${file} : écriture journalisée sous le compte de la plateforme`);
    else if (file in PLATFORM_WRITES) assert.doesNotMatch(source, /companyId|prisma\./, `${file} ne touche aucune donnée d'entreprise`);
  }
});

test("ADMIN-1 impersonation : aucune surface admin ne change de session, de jeton ou d'entreprise", () => {
  const hits: string[] = [];
  for (const root of surfaces) {
    for (const file of filesUnder(root)) {
      const source = readFileSync(file, "utf8");
      for (const marker of [...markers, ...sessionWrites]) {
        if (marker.test(source)) hits.push(`${file} ${marker}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
