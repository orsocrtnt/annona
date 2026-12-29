import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import Module from "node:module";
import test, { beforeEach } from "node:test";
import { join } from "node:path";
import vm from "node:vm";
import type { SystemRole } from "@prisma/client";
import { Prisma } from "@prisma/client";
import * as nextServer from "next/server";
import { toSessionUser, type SessionUser, type SessionUserSource } from "../src/domains/auth/session-user";
import { hasOption, readCompanyPlan } from "../src/domains/company/plan";
import { readOnlyState } from "../src/domains/company/read-only";
import { trialState } from "../src/domains/company/trial";
import { TERMS } from "../src/domains/legal/terms";
import { readSpaceNames } from "../src/lib/company/space-names";
import { miniAdminModules } from "../src/lib/permissions/mini-admin";
import { pageLockedOption } from "../src/lib/permissions/plan-access";
import { termsRequiredOn } from "../src/lib/permissions/terms-access";

/**
 * SESSION-1 (ENF-04) — ce que la connexion et la session envoient au navigateur, rôle par rôle.
 * L'entreprise fictive a TOUS ses champs remplis, chaque valeur sensible portant « SECRET ».
 */
type Row = Record<string, unknown>;

const SETTINGS: Row = {
  plan: {
    tier: "growth",
    options: { autoRounds: true, liveTracking: false, customerNotices: true, einvoicing: false, paymentReminders: false, shops: false },
    billing: {
      source: "stripe", stripeCustomerId: "cus_SECRET", stripeSubscriptionId: "sub_SECRET", subscriptionStatus: "SECRET_status",
      currentPeriodEnd: "SECRET_period", paymentFailedAt: "SECRET_failed", endedAt: "2026-12-20T10:00:00.000Z",
      lastEventCreated: 987654321, processedEventIds: ["evt_SECRET"], updatedAt: "SECRET_updated",
    },
  },
  spaceNames: { production: "Fournil", atelier: "Labo", extra: "SECRET" },
  termsAccepted: [{ document: "cgu", version: TERMS.cgu.version, acceptedAt: "SECRET_date", userId: "SECRET_user" }],
  legal: { rcs: "SECRET" }, einvoicing: { token: "SECRET" }, billing: { iban: "SECRET" }, units: ["SECRET"],
};

const COMPANY = {
  id: "A", name: "Fournil A", slug: "SECRET-slug", logoUrl: "SECRET-logo", email: "SECRET@a.test", phone: "SECRET", address: "SECRET", city: "SECRET",
  country: "SECRET", status: "ACTIVE" as const, cutoffTime: "SECRET", timezone: "Europe/Paris", reminderLeadMinutes: 987654321, settings: SETTINGS,
  legalName: "SECRET", siren: "SECRET", siret: "SECRET", billingAddress: "SECRET", billingPostalCode: "SECRET", billingCity: "SECRET",
  depotLatitude: 987654321, depotLongitude: 987654321, createdAt: new Date("2026-01-05T08:00:00Z"), updatedAt: new Date("2026-06-06T06:06:06Z"),
};

function fullUser(systemRole: SystemRole, options: { settings?: Row; company?: Row | null } = {}) {
  const company = options.company === null ? null : { ...COMPANY, ...options.company };
  return {
    id: "u1", authId: "SECRET-auth", email: "ana@exemple.test", firstName: "Ana", lastName: "Martin", phone: "0600000000", avatarUrl: "https://img.test/a.png",
    settings: { clientPreferences: "SECRET", ...options.settings }, status: "ACTIVE" as const, companyId: company ? "A" : null, roleId: "SECRET-role",
    merchantId: "SECRET-merchant", createdAt: new Date("2026-01-05T08:00:00Z"), updatedAt: new Date(), lastLoginAt: new Date(),
    company,
    role: { id: "SECRET-role", name: "SECRET", slug: "SECRET", description: "SECRET", systemRole, isSystem: true, permissions: [{ id: "SECRET", name: "SECRET", slug: "orders:read" }] },
  };
}

const IDENTITY = {
  id: "u1", email: "ana@exemple.test", firstName: "Ana", lastName: "Martin", phone: "0600000000", avatarUrl: "https://img.test/a.png", companyId: "A",
};
const STAFF_SETTINGS = {
  plan: { tier: "growth", options: (SETTINGS.plan as Row).options, billing: { source: "stripe", endedAt: "2026-12-20T10:00:00.000Z" } },
  spaceNames: { production: "Fournil", atelier: "Labo" },
};
const STAFF_COMPANY = { id: "A", name: "Fournil A", status: "ACTIVE", createdAt: "2026-01-05T08:00:00.000Z", timezone: "Europe/Paris", settings: STAFF_SETTINGS };
/** Fixes pour tout livreur, sauf `liveTracking` : l'offre du fournisseur (« growth », autres options) n'est pas dite. */
const DRIVER_OPTIONS = { autoRounds: false, liveTracking: false, customerNotices: false, einvoicing: false, paymentReminders: false, shops: false };
const MINI = { miniAdmin: { modules: ["orders", "billing"], note: "SECRET" } };

/** Réponse exacte attendue par rôle : une clé en plus ou en moins fait échouer. */
const EXPECTED: Array<{ label: string; user: ReturnType<typeof fullUser>; view: Row }> = [
  {
    label: "gérant", user: fullUser("ADMIN"),
    view: {
      ...IDENTITY, role: { systemRole: "ADMIN" },
      company: { ...STAFF_COMPANY, settings: { ...STAFF_SETTINGS, termsAccepted: [{ document: "cgu", version: TERMS.cgu.version }] } },
    },
  },
  {
    label: "mini admin", user: fullUser("ADMIN", { settings: MINI }),
    view: { ...IDENTITY, role: { systemRole: "ADMIN" }, settings: { miniAdmin: { modules: ["orders", "billing"] } }, company: STAFF_COMPANY },
  },
  ...(["BAKER", "PASTRY_CHEF", "SELLER"] as const).map((role) => ({
    label: `employé ${role}`, user: fullUser(role), view: { ...IDENTITY, role: { systemRole: role }, company: STAFF_COMPANY },
  })),
  {
    label: "livreur", user: fullUser("DRIVER"),
    view: { ...IDENTITY, role: { systemRole: "DRIVER" }, company: { id: "A", name: "Fournil A", settings: { plan: { tier: "start", options: DRIVER_OPTIONS } } } },
  },
  {
    label: "client", user: fullUser("MERCHANT"),
    view: { ...IDENTITY, role: { systemRole: "MERCHANT" }, company: { id: "A", name: "Fournil A", ordersClosed: true } },
  },
  {
    label: "super-admin", user: fullUser("SUPER_ADMIN", { company: null }),
    view: { ...IDENTITY, companyId: null, role: { systemRole: "SUPER_ADMIN" }, company: null },
  },
];

const received = (user: SessionUserSource, now?: Date): SessionUser => JSON.parse(JSON.stringify(toSessionUser(user, now)));
const assertNoSecret = (value: unknown, label: string) => assert.doesNotMatch(JSON.stringify(value), /SECRET|987654321/, label);

test("SESSION-1 : la fixture remplit tous les champs scalaires de Company et User", () => {
  const user = fullUser("ADMIN") as Row;
  for (const [model, row] of [["Company", COMPANY as Row], ["User", user]] as const) {
    const fields = Prisma.dmmf.datamodel.models.find((candidate) => candidate.name === model)!.fields.filter((field) => field.kind !== "object");
    for (const field of fields) assert.ok(row[field.name] !== undefined && row[field.name] !== null, `${model}.${field.name} : à remplir dans la fixture`);
  }
});

for (const { label, user, view } of EXPECTED) {
  test(`SESSION-1 : ${label}, clés exactes de la vue`, () => {
    const result = received(user);
    assert.deepEqual(result, view);
    assertNoSecret(result, label);
  });

  test(`SESSION-1 : ${label}, un champ ajouté plus tard n'est pas envoyé`, () => {
    const plan = SETTINGS.plan as Row;
    const extra = { nouveau: "SECRET" };
    const settings = {
      ...SETTINGS, ...extra,
      plan: { ...plan, ...extra, options: { ...(plan.options as Row), ...extra }, billing: { ...(plan.billing as Row), ...extra } },
      spaceNames: { ...(SETTINGS.spaceNames as Row), ...extra },
      termsAccepted: (SETTINGS.termsAccepted as Row[]).map((entry) => ({ ...entry, ...extra })),
    };
    const later = {
      ...user, ...extra, settings: { ...user.settings, ...extra }, role: { ...user.role, ...extra },
      company: user.company ? { ...user.company, ...extra, settings } : null,
    };
    assert.deepEqual(received(later), view);
  });
}

// --- Les écrans lisent la même chose dans la vue que dans l'entreprise complète ---

const NOW = new Date("2026-12-29T12:00:00Z");
const plan = (source: string, endedAt: string | null, liveTracking = true) => ({
  tier: "start", options: { autoRounds: false, liveTracking, customerNotices: false, einvoicing: false, paymentReminders: true, shops: false }, billing: { source, endedAt },
});
const COMPANIES: Record<string, Row> = {
  "sans offre": { settings: {} },
  "réglages nuls": { settings: null },
  "offre illisible": { settings: { plan: { tier: "x", options: { liveTracking: false } } } },
  "essai en cours": { status: "TRIAL", createdAt: new Date("2026-12-04T08:00:00Z"), settings: {} },
  "essai terminé": { status: "TRIAL", createdAt: new Date("2026-10-01T08:00:00Z"), settings: {} },
  "essai, offre manuelle": { status: "TRIAL", createdAt: new Date("2026-10-01T08:00:00Z"), settings: { plan: plan("manual", null) } },
  "abonnement terminé": { settings: { plan: plan("stripe", "2026-12-20T23:30:00.000Z", false) }, timezone: "America/Martinique" },
  "abonnement actif": { settings: { plan: plan("stripe", null) } },
  "CGU d'une ancienne version": { settings: { termsAccepted: [{ document: "cgu", version: "2020-01-01", acceptedAt: "x", userId: null }] } },
  "CGU acceptées": { settings: { termsAccepted: [{ document: "cgu", version: TERMS.cgu.version, acceptedAt: "x", userId: null }] } },
  "boulangerie fictive": { settings: { demo: true } },
};

test("SESSION-1 : back-office, mêmes options, bandeaux, noms, CGU et mini admin qu'avec l'entreprise complète", () => {
  for (const [name, company] of Object.entries(COMPANIES)) {
    for (const [role, settings] of [["ADMIN", {}], ["ADMIN", MINI], ["ADMIN", { miniAdmin: "illisible" }], ["BAKER", {}], ["PASTRY_CHEF", {}], ["SELLER", {}]] as const) {
      const before = fullUser(role, { settings, company });
      const after = received(before, NOW);
      const label = `${name}, ${role}`;
      assert.deepEqual(trialState(after.company, NOW), trialState(before.company, NOW), label);
      assert.deepEqual(readOnlyState(after.company, NOW), readOnlyState(before.company, NOW), label);
      assert.deepEqual(readSpaceNames(after.company?.settings), readSpaceNames(before.company?.settings), label);
      assert.deepEqual(readCompanyPlan(after.company?.settings).options, readCompanyPlan(before.company?.settings).options, label);
      for (const key of ["autoRounds", "liveTracking", "paymentReminders", "shops"] as const) assert.equal(hasOption(after.company, key), hasOption(before.company, key), `${label}, ${key}`);
      for (const page of ["/dashboard/tracking", "/dashboard/shops", "/shop", "/bakery/stock"]) assert.equal(pageLockedOption(page, after.company), pageLockedOption(page, before.company), label);
      assert.deepEqual(miniAdminModules(after), miniAdminModules(before), label);
      for (const page of ["/dashboard", "/support"]) assert.equal(termsRequiredOn(page, after), termsRequiredOn(page, before), `${label}, ${page}`);
    }
  }
});

test("SESSION-1 : livreur et client, mêmes option de suivi et bandeau, sans l'état de l'abonnement", () => {
  for (const [name, company] of Object.entries(COMPANIES)) {
    const driver = fullUser("DRIVER", { company });
    assert.equal(hasOption(received(driver, NOW).company, "liveTracking"), hasOption(driver.company, "liveTracking"), name);
    // Copie hors réseau d'avant SESSION-1 : entreprise complète, relue par le nouvel écran.
    assert.equal(hasOption(JSON.parse(JSON.stringify(driver.company)), "liveTracking"), hasOption(driver.company, "liveTracking"), name);
    const client = fullUser("MERCHANT", { company });
    const view = received(client, NOW).company!;
    assert.deepEqual(Object.keys(view).sort(), ["id", "name", "ordersClosed"], name);
    assert.equal(view.ordersClosed, readOnlyState(client.company, NOW) !== null, name);
  }
});

// --- Les vraies routes ; seules les frontières externes (Prisma, Supabase, requête Next) sont simulées ---

let current = fullUser("ADMIN");
let provisioned = true;
const auth = { id: "SECRET-auth", email: "ana@exemple.test", email_confirmed_at: "2026-01-05", app_metadata: { providers: ["google"] }, user_metadata: {} };

const authRow = () => {
  const { role, company, ...user } = current;
  const { permissions, ...roleRow } = role;
  // Droits de compte ajoutés pour que la création d'un compte passe la garde de la route.
  return { u: user, c: company, r: roleRow, p: [...permissions, { slug: "users:create" }] };
};
const tables = {
  user: {
    // Comme Prisma : `select` ne rend que les champs demandés, sinon toute la ligne.
    update: async () => current,
    create: async ({ data, select }: { data: Row; select?: Row }) => {
      const row: Row = { ...current, ...data };
      provisioned = true;
      return select ? Object.fromEntries(Object.keys(select).map((key) => [key, row[key]])) : row;
    },
    findFirst: async () => null,
    findUnique: async () => null,
  },
  role: { findFirst: async () => ({ id: "SECRET-role", slug: "admin" }) },
  company: { findFirst: async () => null, create: async () => ({ id: "A" }) },
  slot: { createMany: async () => ({ count: 1 }) },
  authLoginFailure: {
    count: async () => 0, findMany: async () => [], findFirst: async () => null, deleteMany: async () => ({ count: 0 }), createMany: async () => ({ count: 1 }),
    create: async () => ({ id: "f1" }), createManyAndReturn: async () => [],
  },
};
const prisma: Row = {
  ...tables,
  $queryRaw: async (sql: { join(separator: string): string }) => {
    const text = sql.join("?");
    if (text.includes("FROM users u")) return provisioned ? [authRow()] : [];
    if (text.includes("FROM roles")) return [{ id: "r-driver", name: "Livreur", slug: "driver", system_role: "DRIVER" }];
    return [];
  },
  $executeRaw: async () => 1,
  $transaction: async (run: (tx: unknown) => unknown) => run(prisma),
};
const invite = async () => ({ data: { user: { id: "SECRET-invited" } }, error: null });
const EXTERNAL: Record<string, unknown> = {
  "server-only": {},
  "next/headers": { headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) },
  "next/server": { ...nextServer, after: () => undefined },
  "@/services/prisma/client": { prisma },
  "@/services/supabase/server": {
    createClient: async () => ({ auth: {
      getUser: async () => ({ data: { user: auth } }),
      signInWithPassword: async () => ({ data: { user: auth }, error: null }),
      signOut: async () => ({ error: null }),
    } }),
  },
  "@/services/supabase/admin": { createAdminClient: () => ({ auth: { admin: { createUser: invite, inviteUserByEmail: invite } } }) },
};

type Handler = (request: Request) => Promise<Response>;
/** Charge le vrai fichier de route et tous ses vrais modules, sauf `EXTERNAL`. */
function route(file: string): Record<string, Handler> {
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const original = loader._load;
  const root = join(process.cwd(), "src");
  for (const key of Object.keys(require.cache)) if (key.startsWith(root)) delete require.cache[key];
  loader._load = function (request, ...rest) {
    return request in EXTERNAL ? EXTERNAL[request] : original.call(this, request, ...rest);
  };
  try {
    return require(join(root, "app/api", file, "route.ts")) as Record<string, Handler>;
  } finally {
    loader._load = original;
  }
}
const send = (method: string, body: unknown) => new Request("http://local/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => { provisioned = true; });

test("SESSION-1 : connexion, session, synchronisation et profil renvoient exactement la vue du rôle", async () => {
  const calls: Array<[string, () => Promise<Response>, "user" | "data"]> = [
    ["session", ((GET) => () => GET(new Request("http://local")))(route("auth/session").GET!), "user"],
    ["login", ((POST) => () => POST(send("POST", { email: auth.email, password: "local-test-only" })))(route("auth/login").POST!), "user"],
    ["sync", ((POST) => () => POST(send("POST", {})))(route("auth/sync").POST!), "user"],
    ["profile", ((PATCH) => () => PATCH(send("PATCH", { firstName: "Ana", lastName: "Martin", phone: "", avatarUrl: "" })))(route("profile").PATCH!), "data"],
  ];
  for (const { label, user, view } of EXPECTED) {
    current = user;
    for (const [name, call, key] of calls) {
      const response = await call();
      const body = (await response.json()) as Row;
      assert.equal(response.status, 200, `${name}, ${label} : ${JSON.stringify(body)}`);
      assert.deepEqual(body[key], view, `${name}, ${label}`);
      assert.ok(Array.isArray(body.permissions), `${name}, ${label} : droits toujours envoyés`);
      assertNoSecret(body, `${name}, ${label}`);
    }
  }
});

test("SESSION-1 : fin d'inscription Google, la réponse est la vue du gérant", async () => {
  current = fullUser("ADMIN");
  provisioned = false;
  const response = await route("auth/signup/google").POST!(send("POST", { companyName: "Fournil A", firstName: "Ana", lastName: "Martin", acceptTerms: true }));
  const body = (await response.json()) as Row;
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.deepEqual(body.user, EXPECTED[0]!.view);
  assertNoSecret(body, "signup/google");
});

test("SESSION-1 : création d'un compte par le gérant, sans entreprise, réglages ni identifiant d'authentification", async () => {
  current = fullUser("ADMIN");
  const response = await route("users").POST!(send("POST", { firstName: "Luc", lastName: "Petit", email: "luc@exemple.test", roleSlug: "driver" }));
  const body = (await response.json()) as { data: Row };
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.deepEqual(Object.keys(body.data).sort(), ["email", "firstName", "id", "lastName", "merchantId", "phone", "role", "status"]);
  assert.doesNotMatch(JSON.stringify(body), /SECRET-(auth|invited|slug|logo)|cus_|siren/);
});

test("SESSION-1 : contrôle du texte des routes, une réponse `user` passe par la vue", () => {
  const files = readdirSync("src/app/api", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("route.ts"));
  assert.ok(files.length > 50);
  for (const file of files) {
    const source = readFileSync(join("src/app/api", file), "utf8");
    assert.doesNotMatch(source, /\b(?:user|data): (?:auth\.(?:context\.)?|guard\.actor\.)user\b(?!\.)/, file);
    // Dans une réponse JSON : ni `{ user }` ni `{ user: … }` sans la vue (`null` : déconnecté), ni ligne Prisma d'un compte.
    for (const [answer] of source.matchAll(/NextResponse\.json\(\s*\{[\s\S]*?\}/g)) {
      assert.doesNotMatch(answer, /[{,]\s*user\s*(?:[,}]|:(?!\s*(?:toSessionUser\(|null\b)))/, file);
      assert.doesNotMatch(answer, /data:\s*(?:user|updated)\b(?!\.)/, file);
    }
    if (/syncUserFromSupabase\(|getUserByAuthId\(|updateUserProfile\(/.test(source)) assert.match(source, /toSessionUser\(/, file);
  }
});

// --- Livreur hors réseau : public/sw.js ---

test("SESSION-1 : une ancienne copie complète de la session est remplacée au premier chargement en ligne", async () => {
  const listeners: Record<string, (event: unknown) => void> = {};
  const url = "https://app.annona.fr/api/auth/session";
  const old = { user: JSON.parse(JSON.stringify(fullUser("DRIVER"))), permissions: [] };
  const stored = new Map<string, Response>([[url, new Response(JSON.stringify(old))]]);
  const cache = {
    match: async (request: Request) => stored.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => { stored.set(request.url, response); },
    delete: async (request: Request) => stored.delete(request.url),
    keys: async () => [],
  };
  let online = true;
  const fetchStub = async () => {
    if (!online) throw new TypeError("hors réseau");
    return Object.defineProperty(new Response(JSON.stringify({ user: toSessionUser(fullUser("DRIVER")), permissions: [] })), "type", { value: "basic" });
  };
  const self = { location: { origin: "https://app.annona.fr" }, addEventListener: (name: string, listener: (event: unknown) => void) => { listeners[name] = listener; } };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, URL, caches: { open: async () => cache }, fetch: fetchStub, setTimeout, Request, Response, Headers });
  const load = async () => {
    let answer: Promise<Response> | undefined;
    listeners.fetch!({ request: new Request(url), respondWith: (value: Promise<Response>) => { answer = value; } });
    return (await answer!).json() as Promise<Row>;
  };
  await load();
  assertNoSecret(await stored.get(url)!.clone().json(), "copie remplacée");
  online = false;
  assert.deepEqual((await load()).user, EXPECTED.find(({ label }) => label === "livreur")!.view, "rechargement hors réseau : la vue du livreur");
});
