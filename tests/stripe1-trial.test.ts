/**
 * STRIPE-1 (PLA-02, PLA-05) — essai de 30 jours puis lecture seule (décision d'Orso du 23 décembre 2026), et
 * lecture seule après la fin d'un abonnement (décision du 28 décembre 2026) :
 * calcul des jours, entreprises concernées, écritures refusées et gardées, commandes récurrentes et rappels
 * arrêtés, gérant prévenu 7 jours puis 1 jour avant la fin. Base en mémoire, aucun envoi réel.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { trialNoticeFor, trialState } from "../src/domains/company/trial";
import { deliverTrialNoticeJob, queueTrialNotices, type TrialNoticeDb } from "../src/domains/company/trial-notice.service";
import { queueOrderReminders, type NotificationDb } from "../src/domains/notification/merchant-notification.service";
import { lockDeliveryDate, type LockDb } from "../src/domains/order/order-lock.service";
import { readOnlyState } from "../src/domains/company/read-only";
import { TRIAL_ENDED_CODE, TRIAL_OPEN_WRITES, parseRequestLine, trialWriteDenial } from "../src/lib/permissions/trial-access";
import { allOptions } from "../src/domains/company/plan";
import type { TransactionalEmailInput } from "../src/lib/email/transactional-email";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const PARIS = "Europe/Paris";
/** Inscription le 1er décembre 2026 : dernier jour d'essai le 30 décembre, lecture seule le 31. */
const SIGNUP = new Date("2026-12-01T09:00:00Z");
const trialCompany = (extra: Row = {}) => ({ id: "A", status: "TRIAL", createdAt: SIGNUP, timezone: PARIS, settings: {}, ...extra });
const at = (iso: string) => new Date(iso);

test("STRIPE-1 PLA-05 : 30 jours d'essai, lecture seule le 31e jour, comptés dans le fuseau du fournisseur", () => {
  assert.deepEqual(trialState(trialCompany(), SIGNUP), { lastDay: "2026-12-30", daysLeft: 30, ended: false });
  assert.deepEqual(trialState(trialCompany(), at("2026-12-24T12:00:00Z")), { lastDay: "2026-12-30", daysLeft: 7, ended: false });
  assert.deepEqual(trialState(trialCompany(), at("2026-12-30T22:59:00Z")), { lastDay: "2026-12-30", daysLeft: 1, ended: false }, "30 décembre 23 h 59 à Paris");
  assert.deepEqual(trialState(trialCompany(), at("2026-12-30T23:00:00Z")), { lastDay: "2026-12-30", daysLeft: 0, ended: true }, "31 décembre minuit à Paris");
  assert.equal(trialState(trialCompany(), at("2027-03-01T00:00:00Z"))?.daysLeft, 0, "jamais négatif");
  // Inscription à 0 h 30 à Paris (23 h 30 UTC la veille) : le jour compté est celui de Paris.
  assert.equal(trialState(trialCompany({ createdAt: at("2026-11-30T23:30:00Z") }), SIGNUP)?.lastDay, "2026-12-30");
  assert.equal(trialState(trialCompany({ createdAt: SIGNUP.toISOString() }), SIGNUP)?.daysLeft, 30, "date en texte (navigateur)");
});

test("STRIPE-1 PLA-05 : pas d'essai pour une entreprise active ni pour une offre réglée par l'équipe ; une page de paiement ouverte ne prolonge rien", () => {
  const late = at("2027-02-01T09:00:00Z");
  const plan = (billing: Row) => ({ plan: { tier: "start", options: allOptions(true), billing } });
  assert.equal(trialState(trialCompany({ status: "ACTIVE" }), late), null);
  assert.equal(trialState(trialCompany({ settings: plan({ source: "manual" }) }), late), null);
  assert.equal(trialState(trialCompany({ settings: plan({ source: "default", stripeCustomerId: "cus_1" }) }), late)?.ended, true);
  assert.equal(trialState(trialCompany({ settings: plan({ source: "stripe", subscriptionStatus: "past_due" }) }), late)?.ended, true, "premier paiement refusé");
  assert.equal(trialState(null, late), null);
});

test("STRIPE-1 PLA-05 : avis à 7 jours puis au dernier jour, rattrapé si un passage a manqué", () => {
  assert.deepEqual([30, 8, 7, 5, 2, 1, 0].map(trialNoticeFor), [null, null, 7, 7, 7, 1, null]);
});

test("STRIPE-1 PLA-05 : essai terminé → toute nouvelle écriture refusée, lecture et fin des livraisons ouvertes", () => {
  const now = at("2026-12-31T09:00:00Z");
  const denial = (method: string, path: string, role = "ADMIN", company: Row = trialCompany()) => trialWriteDenial({ method, path }, { role, company }, now);
  const refused: Array<[string, string]> = [
    ["PUT", "/api/portal/orders"], ["POST", "/api/portal/orders/o1/reorder"], ["POST", "/api/portal/recurring"], ["PATCH", "/api/portal/recurring/r1"],
    ["PATCH", "/api/orders/o1"], ["PUT", "/api/shipments"], ["POST", "/api/shop/cakes"],
    ["POST", "/api/catalog/products"], ["PATCH", "/api/company/settings"], ["POST", "/api/merchants"], ["POST", "/api/users"],
    ["POST", "/api/route-ajoutee-plus-tard"],
  ];
  for (const [method, path] of refused) {
    assert.equal(denial(method, path)?.status, 403, `${method} ${path}`);
    assert.equal(denial(method, path)?.body.code, TRIAL_ENDED_CODE);
  }
  const open: Array<[string, string]> = [
    ["GET", "/api/orders"], ["HEAD", "/api/orders"],
    ["POST", "/api/billing/checkout"], ["POST", "/api/auth/login"], ["PATCH", "/api/profile"], ["POST", "/api/profile/password"],
    ["POST", "/api/support/t1"], ["POST", "/api/portal/support"],
    // Commandes déjà prises : préparées, livrées, annulées, facturées, retirées en point de vente.
    ["POST", "/api/production/orders/o1/prepared"], ["POST", "/api/driver/stops/s1/delivered"], ["POST", "/api/rounds/validate"],
    ["POST", "/api/stops/s1/move"], ["POST", "/api/orders/o1/cancel"], ["POST", "/api/portal/orders/o1/cancel"],
    ["POST", "/api/invoices/i1/payments"], ["POST", "/api/shop/reception"], ["POST", "/api/shop/cakes/c1/settle"],
    // Un client peut arrêter sa commande récurrente, pas en créer une.
    ["DELETE", "/api/portal/recurring/r1"],
  ];
  for (const [method, path] of open) assert.equal(denial(method, path), null, `${method} ${path}`);
  assert.equal(denial("PUT", "/api/portal/orders", "ADMIN", trialCompany({ status: "ACTIVE" })), null, "offre payée");
  assert.equal(trialWriteDenial({ method: "PUT", path: "/api/portal/orders" }, { role: "ADMIN", company: trialCompany() }, at("2026-12-30T12:00:00Z")), null, "dernier jour");
  assert.equal(trialWriteDenial({ method: "POST", path: "/api/admin/companies/create" }, { role: "SUPER_ADMIN", company: null }, now), null);
});

test("STRIPE-1 PLA-05 : message selon la personne ; le client du fournisseur n'apprend rien de l'abonnement", () => {
  const now = at("2026-12-31T09:00:00Z");
  const message = (role: string) => trialWriteDenial({ method: "PUT", path: "/api/portal/orders" }, { role, company: trialCompany() }, now)!.body.error;
  assert.match(message("ADMIN"), /Abonnement/);
  assert.match(message("BAKER"), /gérant/);
  assert.doesNotMatch(message("MERCHANT"), /essai|abonnement|offre/i);
});

/** Abonnement terminé le 28 décembre 2026 à 10 h (Paris). */
const endedCompany = (billing: Row = {}, extra: Row = {}) =>
  trialCompany({
    status: "ACTIVE",
    settings: { plan: { tier: "start", options: allOptions(false), billing: { source: "stripe", subscriptionStatus: "canceled", endedAt: "2026-12-28T09:00:00.000Z", ...billing } } },
    ...extra,
  });

test("STRIPE-1 PLA-05 : abonnement terminé → même lecture seule que l'essai, message propre à l'abonnement", () => {
  const now = at("2026-12-28T10:00:00Z");
  assert.deepEqual(readOnlyState(endedCompany(), now), { reason: "SUBSCRIPTION_ENDED", since: "2026-12-28" });
  assert.deepEqual(readOnlyState(trialCompany(), at("2026-12-31T09:00:00Z")), { reason: "TRIAL_ENDED", since: "2026-12-30" });
  assert.equal(readOnlyState(endedCompany({ endedAt: null, subscriptionStatus: "active" }), now), null, "abonnement en cours");
  assert.equal(readOnlyState(endedCompany({ source: "manual" }), now), null, "offre réglée par l'équipe");
  assert.equal(readOnlyState(endedCompany({}, { status: "TRIAL" }), now), null, "essai en cours : seul l'essai compte");
  assert.equal(readOnlyState(endedCompany({}, { settings: {} }), now), null, "aucune offre enregistrée");
  assert.equal(readOnlyState(null, now), null);
  const denial = (method: string, path: string, role = "ADMIN") => trialWriteDenial({ method, path }, { role, company: endedCompany() }, now);
  assert.equal(denial("PUT", "/api/portal/orders")?.body.code, "SUBSCRIPTION_ENDED");
  assert.match(denial("PATCH", "/api/company/settings")!.body.error, /abonnement est terminé.*Paramètres › Abonnement/);
  assert.doesNotMatch(denial("PATCH", "/api/company/settings")!.body.error, /essai/i);
  assert.match(denial("POST", "/api/catalog/products", "BAKER")!.body.error, /gérant/);
  assert.doesNotMatch(denial("PUT", "/api/portal/orders", "MERCHANT")!.body.error, /essai|abonnement|offre/i);
  for (const [method, path] of [["GET", "/api/orders"], ["POST", "/api/billing/checkout"], ["POST", "/api/driver/stops/s1/delivered"], ["POST", "/api/orders/o1/cancel"]] as const) {
    assert.equal(denial(method, path), null, `${method} ${path}`);
  }
});

test("STRIPE-1 PLA-05 : la garde commune des API applique la lecture seule, méthode et adresse posées par le middleware", () => {
  assert.deepEqual(parseRequestLine("PUT /api/portal/orders"), { method: "PUT", path: "/api/portal/orders" });
  for (const value of [null, "", "PUT", "auth-id"]) assert.equal(parseRequestLine(value), null);
  const read = (path: string) => readFileSync(path, "utf8");
  assert.match(read("src/services/supabase/middleware.ts"), /requestHeaders\.set\(ANNONA_REQUEST_HEADER, `\$\{request\.method\} \$\{request\.nextUrl\.pathname\}`\)/);
  // Chaque adresse gardée ouverte existe encore.
  for (const { prefix } of TRIAL_OPEN_WRITES) assert.ok(existsSync(`src/app${prefix}`), prefix);
});

// ---------------------------------------------------------------------------
// Traitements planifiés
// ---------------------------------------------------------------------------

const J = "2027-01-05"; // un mardi, après la fin de l'essai
const dayDb = (date: string) => new Date(`${date}T00:00:00.000Z`);

function lockFixture(company: Row) {
  const tables: Record<string, Row[]> = {
    company: [{ cutoffTime: "17:00", depotLatitude: 48.85, depotLongitude: 2.37, ...company }],
    merchant: [
      { id: "M1", companyId: "A", name: "Café", tradeName: null, address: "1 rue A", city: "Paris", active: true, latitude: 48.86, longitude: 2.35 },
      { id: "M2", companyId: "A", name: "Bistrot", tradeName: null, address: "2 rue A", city: "Paris", active: true, latitude: 48.87, longitude: 2.36 },
    ],
    slot: [{ id: "s6", companyId: "A", label: null, startTime: "06:00", endTime: "07:00", active: true, sortOrder: 1 }],
    category: [{ id: "cat", companyId: "A", name: "Pains", sortOrder: 1, active: true }],
    product: [{ id: "baguette", companyId: "A", categoryId: "cat", name: "Baguette", unit: "pièce", basePriceCents: 110, vatRateBasisPoints: 550, active: true, sortOrder: 1, photoUrl: null }],
    merchantPrice: [],
    recurringOrder: [{ id: "r1", companyId: "A", merchantId: "M1", slotId: "s6", weekdays: [1, 2, 3, 4, 5, 6, 7], active: true, createdAt: new Date(1) }],
    recurringOrderLine: [{ id: "rl1", companyId: "A", recurringOrderId: "r1", productId: "baguette", quantity: 20 }],
    order: [{ id: "o2", companyId: "A", merchantId: "M2", reference: "C-2", deliveryDate: dayDb(J), slotId: "s6", status: "VALIDATED", origin: "MANUAL", notes: null, lockedAt: null, preparedAt: null }],
    orderLine: [{ id: "l2", companyId: "A", orderId: "o2", productId: "baguette", quantityOrdered: 5, quantityDelivered: null, unitPriceFrozenCents: null, createdAt: new Date(1) }],
    round: [], stop: [], auditLog: [], promotion: [], promotionMerchant: [],
  };
  const category = tables.category![0]!;
  const db = createMemoryDb(tables, { decorate: { product: (row) => ({ category, ...row }) } }) as unknown as LockDb;
  return { tables, db };
}

test("STRIPE-1 PLA-05 : essai terminé → les commandes récurrentes ne se créent plus, celles déjà prises sont verrouillées", async () => {
  const now = at("2027-01-04T18:00:00Z");
  const ended = lockFixture(trialCompany());
  const summary = await lockDeliveryDate("A", J, { now, db: ended.db });
  assert.equal(summary.recurringGenerated, 0);
  assert.deepEqual(summary.recurringSkipped, [{ recurringOrderId: "r1", reason: "TRIAL_ENDED" }]);
  assert.equal(ended.tables.order!.length, 1);
  assert.equal(ended.tables.order![0]!.status, "LOCKED");
  const cancelled = lockFixture(endedCompany());
  assert.deepEqual((await lockDeliveryDate("A", J, { now, db: cancelled.db })).recurringSkipped, [{ recurringOrderId: "r1", reason: "SUBSCRIPTION_ENDED" }]);
  assert.equal(cancelled.tables.order![0]!.status, "LOCKED", "abonnement terminé : la commande déjà prise part quand même");
  const paid = lockFixture(trialCompany({ status: "ACTIVE" }));
  assert.equal((await lockDeliveryDate("A", J, { now, db: paid.db })).recurringGenerated, 1, "offre payée : la récurrente reprend");
});

function noticeFixture(companies: Row[]) {
  const tables: Record<string, Row[]> = {
    company: companies,
    role: [{ id: "r-admin", systemRole: "ADMIN" }, { id: "r-baker", systemRole: "BAKER" }],
    user: [
      { id: "boss", companyId: "A", roleId: "r-admin", status: "ACTIVE", email: "boss@exemple.test", firstName: "Camille", settings: {} },
      { id: "mini", companyId: "A", roleId: "r-admin", status: "ACTIVE", email: "mini@exemple.test", firstName: "Mini", settings: { miniAdmin: { modules: ["orders"] } } },
      { id: "off", companyId: "A", roleId: "r-admin", status: "INACTIVE", email: "off@exemple.test", firstName: "Off", settings: {} },
      { id: "baker", companyId: "A", roleId: "r-baker", status: "ACTIVE", email: "baker@exemple.test", firstName: "Fournil", settings: {} },
    ],
    operationJob: [],
    merchant: [{ id: "M1", companyId: "A", name: "Café", active: true, kind: "CLIENT" }],
    order: [], recurringOrder: [],
  };
  const db = createMemoryDb(tables, {
    decorate: { operationJob: (row) => ({ status: row.status ?? "PENDING", attempts: 0, nextAttemptAt: row.createdAt }) },
  });
  return { tables, db: db as unknown as TrialNoticeDb & NotificationDb };
}

test("STRIPE-1 PLA-05 : le gérant est prévenu une fois à 7 jours et une fois au dernier jour", async () => {
  const { tables, db } = noticeFixture([trialCompany({ name: "Fournil A" }), trialCompany({ id: "B", name: "Payé", status: "ACTIVE" })]);
  assert.equal((await queueTrialNotices({ now: at("2026-12-23T06:10:00Z"), db })).queued, 0, "8 jours : trop tôt");
  assert.equal((await queueTrialNotices({ now: at("2026-12-24T06:10:00Z"), db })).queued, 1);
  await queueTrialNotices({ now: at("2026-12-25T06:10:00Z"), db });
  await queueTrialNotices({ now: at("2026-12-30T06:10:00Z"), db });
  await queueTrialNotices({ now: at("2026-12-31T06:10:00Z"), db });
  assert.deepEqual(tables.operationJob!.map((job) => job.jobKey), ["pla05-trial:A:7:boss", "pla05-trial:A:1:boss"], "ni mini admin, ni compte inactif, ni autre rôle");
});

test("STRIPE-1 PLA-05 : les avis partent avec le passage quotidien de facturation, sans pouvoir le bloquer", () => {
  const route = readFileSync("src/app/api/cron/billing/route.ts", "utf8");
  assert.ok(route.indexOf("await sendTrialNotices(now)") > route.indexOf("Bearer ${secret}"), "après le contrôle du secret");
  assert.match(route, /trial-notices-crash/);
  assert.match(readFileSync("src/domains/operations/operation-job.service.ts", "utf8"), /=== "TRIAL_NOTICE"/);
});

test("STRIPE-1 PLA-05 : e-mail de fin d'essai, contenu et abandon si une offre a été prise entre-temps", async () => {
  const { tables, db } = noticeFixture([trialCompany({ name: "Fournil A" })]);
  const sent: TransactionalEmailInput[] = [];
  const send = async (input: TransactionalEmailInput) => { sent.push(input); return { status: "sent" as const, mode: "test" as const, recipient: input.to }; };
  const payload = { kind: "TRIAL_NOTICE", companyId: "A", userId: "boss" };
  const deps = { db, send, now: at("2026-12-24T06:11:00Z"), appUrl: "https://app.test", replayWindowStart: null };
  await deliverTrialNoticeJob(payload, "pla05-trial:A:7:boss", deps);
  assert.equal(sent[0]!.to, "boss@exemple.test");
  assert.equal(sent[0]!.idempotencyKey, "pla05-trial:A:7:boss");
  assert.match(sent[0]!.subject, /7 jours/);
  assert.match(sent[0]!.text, /30 décembre 2026/);
  assert.match(sent[0]!.text, /https:\/\/app\.test\/settings\/subscription/);
  await deliverTrialNoticeJob(payload, "pla05-trial:A:1:boss", { ...deps, now: at("2026-12-30T06:11:00Z") });
  assert.match(sent[1]!.subject, /[Dd]ernier jour/);
  tables.company![0]!.status = "ACTIVE";
  await deliverTrialNoticeJob(payload, "pla05-trial:A:1:boss", deps);
  assert.equal(sent.length, 2, "offre prise : aucun e-mail");
  tables.company![0]!.status = "TRIAL";
  await assert.rejects(
    deliverTrialNoticeJob(payload, "k", { ...deps, send: async () => ({ status: "disabled" as const, mode: "disabled" as const, reason: "disabled" }) }),
    (error: { skipped?: boolean }) => error.skipped === true,
    "e-mail désactivé : tâche close sans essai de plus"
  );
});

test("STRIPE-1 NOT-01 : essai terminé → pas de rappel aux clients, qui ne peuvent plus commander", async () => {
  const company = trialCompany({ cutoffTime: "17:00", reminderLeadMinutes: 120 });
  const { db } = noticeFixture([company]);
  const windows = async (now: string) => (await queueOrderReminders({ now: at(now), db })).windows.length;
  assert.equal(await windows("2026-12-30T15:00:00Z"), 1, "dernier jour d'essai");
  assert.equal(await windows("2026-12-31T15:00:00Z"), 0);
});
