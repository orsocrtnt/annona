/**
 * STRIPE-1 (PLA-05) — passage en réel : clé et interrupteur, test et réel jamais mélangés, prélèvement SEPA,
 * double paiement, rejeu et désordre. Stripe et Prisma sont simulés, jamais la fonction testée.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type Stripe from "stripe";
import { ANNONA_STRIPE_ACCOUNT, planCatalog, stripeKeyAccount, syncCatalog } from "../scripts/stripe/catalog";
import { changeSubscription, createCheckoutSession, createPortalSession, type StripeBilling } from "../src/domains/billing/stripe-billing.service";
import type { StripeSubscriptionLike } from "../src/domains/billing/stripe-plan";
import { STRIPE_WEBHOOK_EVENTS, handleStripeEvent, type StripeEventLike, type StripeWebhookDb } from "../src/domains/billing/stripe-webhook.service";
import { allOptions, billingLabel, companyPlanView, readCompanyPlan, stripeLookupKey, type BillingMode, type PlanOptionKey } from "../src/domains/company/plan";
import { saveCompanyPlan } from "../src/domains/company/company-plan.service";
import { readOnlyState } from "../src/domains/company/read-only";
import { resolveApiError } from "../src/lib/api/route-handler";
import { readStripeConfig, stripeKeyMode } from "../src/lib/billing/stripe-config";
import type { OperationalIncident } from "../src/lib/operations/incident-reporter";
import { createFakeStripe } from "./helpers/fake-stripe";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;

// Clés volontairement trop courtes pour ressembler à de vraies.
const LIVE = "sk_live_x1";
const TEST = "sk_test_x1";
const NOW = new Date("2027-01-10T10:00:00Z");
const actor = { companyId: "A", userId: "u1", email: "a@example.test" };
const choice = { tier: "growth" as const, options: ["liveTracking" as PlanOptionKey] };

function sub(id: string, status: string, extra: Partial<StripeSubscriptionLike> = {}): StripeSubscriptionLike {
  return {
    id,
    status,
    customer: "cus_live",
    metadata: { companyId: "A" },
    items: { data: ["base", "liveTracking"].map((piece) => ({ id: `si_${piece}`, price: { id: `price_${piece}`, lookup_key: stripeLookupKey(piece as "base", "growth") }, current_period_end: 1_802_000_000 })) },
    latest_invoice: { id: `in_${id}`, status: "open" },
    ...extra,
  };
}

function world(options: { status?: string; createdAt?: string; plan?: unknown; mode?: BillingMode; checkoutOpen?: boolean } = {}) {
  const mode = options.mode ?? "live";
  const tables: Record<string, Row[]> = {
    company: [{
      id: "A", name: "Fournisseur A", status: options.status ?? "TRIAL", createdAt: new Date(options.createdAt ?? "2027-01-01T08:00:00Z"),
      timezone: "Europe/Paris", settings: { units: ["kg"], ...(options.plan ? { plan: options.plan } : {}) }, updatedAt: new Date("2027-01-01T08:00:00Z"),
    }],
    auditLog: [],
  };
  const db = createMemoryDb(tables) as unknown as StripeWebhookDb;
  const stripe = createFakeStripe();
  const incidents: OperationalIncident[] = [];
  const company = () => tables.company![0]!;
  let sequence = 0;
  const event = (type: string, object: unknown, extra: Partial<StripeEventLike> = {}): StripeEventLike => ({
    id: `evt_${(sequence += 1)}`, type, created: 1_800_000_000 + sequence, livemode: mode === "live", data: { object }, ...extra,
  });
  const billingGateway: StripeBilling = { client: stripe.client, mode, checkoutOpen: options.checkoutOpen ?? true };
  return {
    db, stripe, incidents, company, event, gateway: billingGateway,
    plan: () => readCompanyPlan(company().settings),
    readOnly: () => readOnlyState(company() as never, NOW)?.reason ?? null,
    receive: (evt: StripeEventLike) =>
      handleStripeEvent(evt, { db, mode, stripe: stripe.client, now: NOW, report: async (incident) => incidents.push(incident) }),
    pay: () => createCheckoutSession(billingGateway, actor, choice, "https://app.test", db as never),
    /** Premier prélèvement SEPA : état chez Stripe. */
    sepa(id: string, state: "processing" | "paid" | "failed") {
      stripe.payments.set(`in_${id}`, [state === "processing" ? "processing" : state === "paid" ? "succeeded" : "requires_payment_method"]);
      if (state === "paid") stripe.paid.add(id);
      stripe.subscriptions.set(id, sub(id, state === "failed" ? "past_due" : "active", { latest_invoice: { id: `in_${id}`, status: state === "paid" ? "paid" : "open" } }));
    },
  };
}

const invoiceOf = (id: string) => ({ id: `in_${id}`, customer: "cus_live", parent: { subscription_details: { subscription: id, metadata: { companyId: "A" } } } });
const sessionOf = (id: string) => ({ id: "cs_1", mode: "subscription", subscription: id, client_reference_id: "A", metadata: { companyId: "A" }, payment_status: "unpaid" });
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

/** Offre de test telle que l'ancien code l'a enregistrée : sans mode. */
const oldTestPlan = (billing: Row = {}) => ({
  tier: "start", options: allOptions(true),
  billing: { source: "stripe", stripeCustomerId: "cus_test", stripeSubscriptionId: "sub_test", subscriptionStatus: "active", lastEventCreated: 5, processedEventIds: ["evt_old"], ...billing },
});

test("STRIPE-1 : clé réelle acceptée seulement sur le site en production", () => {
  for (const prefix of ["sk", "rk"]) {
    const env = { STRIPE_SECRET_KEY: `${prefix}_live_x1`, STRIPE_WEBHOOK_SECRET: "whsec_1" };
    for (const VERCEL_ENV of [undefined, "", "preview", "development"]) assert.equal(readStripeConfig({ ...env, VERCEL_ENV }), null, String(VERCEL_ENV));
    assert.equal(readStripeConfig({ ...env, VERCEL_ENV: "production" })?.mode, "live");
  }
  assert.equal(readStripeConfig({ STRIPE_SECRET_KEY: TEST, VERCEL_ENV: "production" })?.mode, "test");
  for (const key of ["pk_live_x1", "sk_live_", "live", "", undefined, `x ${LIVE}`]) assert.equal(stripeKeyMode(key), null);
});

test("STRIPE-1 : interrupteur selon la clé et l'endroit, et valeurs douteuses", () => {
  const open = (key: string, value?: string, webhook = "whsec_1", VERCEL_ENV: string | undefined = "production") =>
    readStripeConfig({ STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: webhook, VERCEL_ENV, STRIPE_CHECKOUT: value })?.checkoutOpen;
  assert.equal(open(LIVE), false, "réel, rien de posé : fermé");
  assert.equal(open(LIVE, "on"), true);
  assert.equal(open(TEST), false, "test sur le site en ligne : la carte de test donnerait un abonnement gratuit");
  assert.equal(open(TEST, "on"), true, "test sur le site en ligne : ouvert exprès");
  for (const value of ["", "off", "true", "1", "oui"]) assert.equal(open(TEST, value), false, value);
  for (const place of ["", "preview", "development"]) {
    assert.equal(open(TEST, undefined, "whsec_1", place), true, `test ailleurs (${place}) : ouvert`);
    assert.equal(open(TEST, "off", "whsec_1", place), false, place);
  }
  for (const value of ["", "off", "true", "1", "oui"]) assert.equal(open(LIVE, value), false, value);
  assert.equal(open(LIVE, "on", ""), false, "pas de secret du webhook : un client serait débité sans offre");
});

test("STRIPE-1 : interrupteur fermé, aucun nouvel abonnement mais rien de cassé pour qui paie", async () => {
  const w = world({ checkoutOpen: false });
  await assert.rejects(w.pay(), (error) => {
    assert.deepEqual([resolveApiError(error).status, resolveApiError(error).code], [503, "BILLING_CHECKOUT_CLOSED"]);
    assert.match(resolveApiError(error).message, /pas encore ouvert/);
    return true;
  });
  assert.deepEqual(w.stripe.calls, [], "Stripe n'est même pas appelé");
  // Abonné existant : webhook, portail, changement d'offre.
  w.sepa("sub_1", "paid");
  assert.equal((await w.receive(w.event("invoice.paid", invoiceOf("sub_1")))).outcome, "applied");
  assert.equal((await createPortalSession(w.gateway, actor, "https://app.test", w.db as never)).url, "https://portal.stripe.test/cus_live");
  assert.deepEqual(await changeSubscription(w.gateway, actor, { tier: "growth", options: ["liveTracking", "shops"] }, w.db as never), { changed: true });
  w.stripe.subscriptions.get("sub_1")!.status = "canceled";
  await w.receive(w.event("customer.subscription.deleted", sub("sub_1", "canceled")));
  assert.equal(w.readOnly(), "SUBSCRIPTION_ENDED", "la résiliation est toujours prise en compte");
});

test("STRIPE-1 : en réel, un identifiant de test n'est jamais envoyé à Stripe ; nouveau client créé", async () => {
  const w = world({ status: "ACTIVE", plan: oldTestPlan() });
  await assert.rejects(createPortalSession(w.gateway, actor, "https://app.test", w.db as never), code("NO_SUBSCRIPTION"));
  await assert.rejects(changeSubscription(w.gateway, actor, choice, w.db as never), code("NO_SUBSCRIPTION"));
  await w.pay();
  assert.equal(w.stripe.sessions[0]!.params.customer, "cus_new1");
  assert.ok(!JSON.stringify([w.stripe.calls, w.stripe.sessions]).includes("_test"), "aucune trace des identifiants de test");
  const { billing } = w.plan();
  assert.deepEqual([billing.mode, billing.stripeCustomerId, billing.stripeSubscriptionId], ["live", "cus_new1", null]);
  assert.equal(billingLabel(billing), "none", "l'abonnement de test ne passe pas pour un vrai");
  const view = companyPlanView(readCompanyPlan({ plan: oldTestPlan() }), "live");
  assert.deepEqual([view.hasSubscription, view.hasPortal], [false, false]);
  assert.equal(companyPlanView(readCompanyPlan({ plan: oldTestPlan() }), "test").hasSubscription, true, "rien ne change en mode test");
});

test("STRIPE-1 : abonnement de test résilié, ouvrir le paiement réel ne rouvre rien et ne laisse pas « résilié »", async () => {
  const w = world({ status: "ACTIVE", plan: oldTestPlan({ subscriptionStatus: "canceled", endedAt: "2026-12-25T10:00:00.000Z" }) });
  await w.pay();
  assert.equal(w.readOnly(), "SUBSCRIPTION_ENDED");
  // Sans statut « canceled », la suppression des données (`company-erasure.service.ts`) ne peut pas partir.
  assert.equal(w.plan().billing.subscriptionStatus, null);
});

test("STRIPE-1 : événement de l'autre mode accusé et ignoré, sans lecture ni écriture", async () => {
  for (const [mode, livemode] of [["live", false], ["live", undefined], ["test", true]] as const) {
    const w = world({ mode });
    w.sepa("sub_1", "paid");
    const before = structuredClone(w.company());
    assert.deepEqual(await w.receive(w.event("customer.subscription.created", sub("sub_1", "active"), { livemode })), { outcome: "ignored", reason: "WRONG_MODE" });
    assert.deepEqual(w.company(), before);
    assert.deepEqual(w.stripe.calls, []);
  }
});

test("STRIPE-1 : un serveur en mode test ne touche jamais à un abonnement réel", async () => {
  const live = { ...oldTestPlan({ stripeCustomerId: "cus_live", stripeSubscriptionId: "sub_live" }) };
  (live.billing as Row).mode = "live";
  const w = world({ mode: "test", status: "ACTIVE", plan: live });
  const before = structuredClone(w.company());
  w.sepa("sub_9", "paid");
  assert.deepEqual(await w.receive(w.event("customer.subscription.created", sub("sub_9", "active"))), { outcome: "ignored", reason: "LIVE_COMPANY" });
  for (const run of [w.pay(), createPortalSession(w.gateway, actor, "x", w.db as never), changeSubscription(w.gateway, actor, choice, w.db as never)]) await assert.rejects(run, code("BILLING_LIVE_COMPANY"));
  assert.deepEqual(w.company(), before);
});

test("STRIPE-1 SEPA : prélèvement en cours → offre ouverte ; réussi → mention retirée", async () => {
  const w = world({ createdAt: "2026-11-01T08:00:00Z" });
  assert.equal(w.readOnly(), "TRIAL_ENDED");
  w.sepa("sub_1", "processing");
  await w.receive(w.event("checkout.session.completed", sessionOf("sub_1")));
  assert.equal(w.readOnly(), null);
  assert.equal(w.company().status, "ACTIVE");
  assert.equal(w.plan().tier, "growth");
  assert.deepEqual(w.plan().options, { ...allOptions(false), liveTracking: true });
  assert.ok(companyPlanView(w.plan(), "live").paymentPendingAt);
  // Rien d'encaissé : pas d'options en plus, pas de second paiement.
  await assert.rejects(changeSubscription(w.gateway, actor, { tier: "established", options: [] }, w.db as never), code("PAYMENT_PENDING"));
  await assert.rejects(w.pay(), code("PAYMENT_PENDING"));
  w.sepa("sub_1", "paid");
  await w.receive(w.event("checkout.session.async_payment_succeeded", sessionOf("sub_1")));
  const { billing } = w.plan();
  assert.deepEqual([billing.paymentPendingAt, billing.beforeFirstPayment, billing.firstPaymentFailedAt, billing.mode], [null, null, null, "live"]);
  assert.equal(w.readOnly(), null);
});

test("STRIPE-1 SEPA : premier prélèvement refusé → tout revient comme avant, et le suivant n'ouvre rien avant l'encaissement", async () => {
  const ended = { tier: "start", options: allOptions(false), billing: { source: "stripe", mode: "live", stripeCustomerId: "cus_live", stripeSubscriptionId: "sub_0", subscriptionStatus: "canceled", endedAt: "2027-01-02T10:00:00.000Z" } };
  for (const [name, options, reason] of [
    ["essai en cours", {}, null],
    ["essai terminé", { createdAt: "2026-11-01T08:00:00Z" }, "TRIAL_ENDED"],
    ["ancien abonné", { status: "ACTIVE", plan: ended }, "SUBSCRIPTION_ENDED"],
  ] as const) {
    const w = world(options);
    if (name === "ancien abonné") { w.stripe.subscriptions.set("sub_0", sub("sub_0", "canceled")); w.stripe.paid.add("sub_0"); }
    const before = { status: w.company().status, tier: w.plan().tier, options: w.plan().options };
    w.sepa("sub_1", "processing");
    await w.receive(w.event("checkout.session.completed", sessionOf("sub_1")));
    assert.equal(w.readOnly(), null, `${name} : ouvert pendant le prélèvement`);
    w.sepa("sub_1", "failed");
    await w.receive(w.event("checkout.session.async_payment_failed", sessionOf("sub_1")));
    await w.receive(w.event("invoice.payment_failed", invoiceOf("sub_1")));
    assert.equal(w.readOnly(), reason, name);
    assert.deepEqual({ status: w.company().status, tier: w.plan().tier, options: w.plan().options }, before, name);
    const view = companyPlanView(w.plan(), "live");
    assert.ok(view.firstPaymentFailedAt);
    assert.equal(view.hasSubscription, false, "l'offre peut être reprise");
    // Nouvel essai : l'abonnement jamais payé est annulé avec sa facture, l'accès attend l'encaissement.
    await w.pay();
    assert.ok(w.stripe.calls.includes("cancel:sub_1") && w.stripe.calls.includes("void:in_sub_1"));
    w.sepa("sub_2", "processing");
    await w.receive(w.event("customer.subscription.created", sub("sub_2", "active")));
    assert.equal(w.readOnly(), reason, `${name} : pas d'accès gratuit à répétition`);
    assert.ok(companyPlanView(w.plan(), "live").paymentPendingAt);
    w.sepa("sub_2", "paid");
    await w.receive(w.event("invoice.paid", invoiceOf("sub_2")));
    assert.equal(w.readOnly(), null);
    assert.equal(w.plan().billing.firstPaymentFailedAt, null);
  }
});

test("STRIPE-1 SEPA : abonnement jamais payé puis terminé → jamais « résilié » (pas de suppression des données)", async () => {
  const w = world();
  w.sepa("sub_1", "failed");
  w.stripe.subscriptions.get("sub_1")!.status = "canceled";
  await w.receive(w.event("customer.subscription.deleted", sub("sub_1", "canceled")));
  assert.equal(w.plan().billing.subscriptionStatus, "incomplete_expired");
  assert.equal(w.company().status, "TRIAL");
  assert.deepEqual(w.plan().options, allOptions(true), "l'essai garde toutes ses options");
});

test("STRIPE-1 SEPA : renouvellement refusé → aucune coupure pendant les relances ; impayé pour de bon → lecture seule", async () => {
  const w = world({ status: "ACTIVE" });
  w.sepa("sub_1", "paid");
  await w.receive(w.event("invoice.paid", invoiceOf("sub_1")));
  w.stripe.subscriptions.set("sub_1", sub("sub_1", "active", { latest_invoice: { id: "in_2", status: "open" } }));
  w.stripe.payments.set("in_2", ["processing"]);
  await w.receive(w.event("customer.subscription.updated", sub("sub_1", "active")));
  assert.ok(w.plan().billing.paymentPendingAt);
  w.stripe.payments.set("in_2", ["requires_payment_method"]);
  w.stripe.subscriptions.get("sub_1")!.status = "past_due";
  await w.receive(w.event("invoice.payment_failed", invoiceOf("sub_1")));
  assert.equal(w.readOnly(), null);
  assert.equal(w.plan().options.liveTracking, true);
  assert.ok(w.plan().billing.paymentFailedAt);
  w.stripe.subscriptions.get("sub_1")!.status = "unpaid";
  await w.receive(w.event("customer.subscription.updated", sub("sub_1", "unpaid")));
  assert.equal(w.readOnly(), "SUBSCRIPTION_ENDED");
});

test("STRIPE-1 : événements rejoués ou dans le désordre → même résultat", async () => {
  // Trois événements d'un prélèvement refusé, chacun reçu avec l'état final chez Stripe, dans tous les ordres.
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const final of ["paid", "failed"] as const) {
    const results = [];
    for (const order of orders) {
      const w = world();
      w.sepa("sub_1", "processing");
      await w.receive(w.event("customer.subscription.created", sub("sub_1", "active")));
      w.sepa("sub_1", final);
      const events = [
        w.event("customer.subscription.updated", sub("sub_1", "active")),
        w.event(final === "paid" ? "invoice.paid" : "invoice.payment_failed", invoiceOf("sub_1")),
        w.event("checkout.session.completed", sessionOf("sub_1")),
      ];
      for (const index of [...order, ...order]) await w.receive(events[index]!);
      const { tier, options, billing } = w.plan();
      results.push({ status: w.company().status, tier, options, source: billing.source, endedAt: billing.endedAt, pending: billing.paymentPendingAt, failed: Boolean(billing.firstPaymentFailedAt) });
    }
    for (const result of results) assert.deepEqual(result, results[0]);
    assert.equal(results[0]!.status, final === "paid" ? "ACTIVE" : "TRIAL");
  }
});

test("STRIPE-1 : deux onglets → une seule page de paiement valable, un seul client Stripe", async () => {
  const w = world();
  await Promise.all([w.pay(), w.pay()].map((run) => run.catch(() => null)));
  assert.ok(w.stripe.sessions.filter((session) => session.status === "open").length <= 1);
  assert.equal(new Set(w.stripe.sessions.map((session) => session.params.customer)).size, 1);
  await w.pay();
  assert.deepEqual(w.stripe.sessions.map((session) => session.status), ["expired", "expired", "open"]);
});

test("STRIPE-1 : payé dans l'autre onglet, webhook pas encore reçu → second paiement refusé", async () => {
  for (const [state, expected] of [["paid", "SUBSCRIPTION_EXISTS"], ["processing", "PAYMENT_PENDING"]] as const) {
    const w = world();
    await w.pay();
    w.sepa("sub_1", state);
    w.stripe.subscriptions.get("sub_1")!.customer = "cus_new1";
    await assert.rejects(w.pay(), code(expected));
    assert.equal(w.stripe.sessions.length, 1);
    assert.ok(!w.stripe.calls.some((name) => name.startsWith("cancel:")), "un abonnement payé ou en route n'est jamais annulé");
  }
});

test("STRIPE-1 : second abonnement payé malgré tout → celui qui est payé l'emporte, l'équipe est prévenue", async () => {
  const w = world();
  w.sepa("sub_1", "processing");
  await w.receive(w.event("customer.subscription.created", sub("sub_1", "active")));
  w.sepa("sub_2", "paid");
  await w.receive(w.event("customer.subscription.created", sub("sub_2", "active")));
  assert.equal(w.plan().billing.stripeSubscriptionId, "sub_2");
  assert.equal(w.incidents.length, 1);
  // Le premier échoue : le client qui a payé garde son accès.
  w.sepa("sub_1", "failed");
  assert.deepEqual(await w.receive(w.event("invoice.payment_failed", invoiceOf("sub_1"))), { outcome: "ignored", reason: "OTHER_SUBSCRIPTION" });
  assert.equal(w.company().status, "ACTIVE");
  assert.equal(w.plan().options.liveTracking, true);
});

test("STRIPE-1 : fin de l'ancien abonnement pas encore reçue, nouveau prélèvement refusé → lecture seule quand même", async () => {
  const w = world({ status: "ACTIVE" });
  w.sepa("sub_1", "paid");
  await w.receive(w.event("invoice.paid", invoiceOf("sub_1")));
  w.stripe.subscriptions.get("sub_1")!.status = "canceled";
  w.sepa("sub_2", "processing");
  await w.receive(w.event("customer.subscription.created", sub("sub_2", "active")));
  w.sepa("sub_2", "failed");
  await w.receive(w.event("invoice.payment_failed", invoiceOf("sub_2")));
  assert.equal(w.readOnly(), "SUBSCRIPTION_ENDED");
});

test("STRIPE-1 : contestation après un paiement réussi → équipe prévenue, rien d'écrit", async () => {
  const w = world({ status: "ACTIVE" });
  const before = structuredClone(w.company());
  await w.receive(w.event("charge.dispute.created", { id: "dp_1", reason: "debit_not_authorized" }));
  assert.equal(w.incidents.length, 1);
  assert.deepEqual(w.company(), before);
});

test("STRIPE-1 : Stripe en panne → message clair, jamais une erreur 500 à l'écran ; le webhook, lui, échoue pour être renvoyé", async () => {
  const outage = Object.assign(new Error("connexion"), { type: "StripeConnectionError" });
  const w = world({ status: "ACTIVE" });
  w.sepa("sub_1", "paid");
  await w.receive(w.event("invoice.paid", invoiceOf("sub_1")));
  w.stripe.fail(outage);
  const fresh = world();
  fresh.stripe.fail(outage);
  const log = console.error;
  console.error = () => {};
  try {
    for (const run of [fresh.pay(), createPortalSession(w.gateway, actor, "x", w.db as never), changeSubscription(w.gateway, actor, choice, w.db as never)]) {
      await assert.rejects(run, (error) => {
        assert.deepEqual([resolveApiError(error).status, resolveApiError(error).code], [503, "BILLING_PROVIDER_ERROR"]);
        return true;
      });
    }
  } finally {
    console.error = log;
  }
  await assert.rejects(w.receive(w.event("invoice.payment_failed", invoiceOf("sub_1"))), /connexion/);
  assert.equal(w.plan().billing.paymentFailedAt, null);
});

function fakeCatalog() {
  const writes: string[] = [];
  const write = (name: string) => async (params: { id?: string }) => { writes.push(name); return { id: params.id ?? "x" }; };
  const missing = Object.assign(new Error(), { statusCode: 404 });
  const client = {
    products: { retrieve: async () => { throw missing; }, create: write("product"), update: write("product") },
    prices: { list: async () => ({ data: [] }), create: write("price"), update: write("price") },
    billingPortal: { configurations: { list: async () => ({ data: [] }), create: write("portal"), update: write("portal") } },
  } as unknown as Stripe;
  return { client, writes };
}

test("STRIPE-1 : catalogue réel montré avant toute écriture, rien sans confirmation", async () => {
  const { client, writes } = fakeCatalog();
  assert.equal((await planCatalog(client)).length, 6 + 18 + 1, "6 produits, 18 prix, 1 portail");
  const lines: string[] = [];
  assert.equal(await syncCatalog(client, { print: (line) => lines.push(line), confirm: async () => false }), 0);
  assert.deepEqual(writes, []);
  assert.ok(lines.some((line) => line.includes("Socle Annona, Départ = 79 €")));
  await syncCatalog(client, { print: () => {}, confirm: async () => true });
  assert.equal(writes.length, 25);
  const script = readFileSync("scripts/stripe/sync-catalog.ts", "utf8");
  assert.doesNotMatch(script.slice(script.indexOf("async function syncLive"), script.indexOf("async function main")), /process\.env/, "clé réelle jamais lue dans l'environnement");
});

test("STRIPE-1 : le mode d'emploi cite chaque événement et la version d'API du code", () => {
  const doc = readFileSync("docs/OPERATIONS.md", "utf8");
  for (const type of STRIPE_WEBHOOK_EVENTS) assert.ok(doc.includes(`\`${type}\``), type);
  const version = /ApiVersion = '([^']+)'/.exec(readFileSync("node_modules/stripe/cjs/apiVersion.js", "utf8"))![1]!;
  assert.ok(doc.includes(version), version);
});

// Défauts trouvés par la contre-vérification du 29 décembre 2026.

/** Entreprise ouverte pendant son premier prélèvement SEPA. */
async function pendingWorld(options: Parameters<typeof world>[0] = {}) {
  const w = world(options);
  w.sepa("sub_1", "processing");
  await w.receive(w.event("customer.subscription.created", sub("sub_1", "active")));
  return w;
}

test("STRIPE-1 : prix de la grille changé → l'abonné garde ses options et son prix", async () => {
  const w = world({ status: "ACTIVE" });
  w.sepa("sub_1", "paid");
  // Stripe donne la clé de recherche au nouveau prix ; l'ancien, gardé par l'abonné, n'a plus que ses métadonnées.
  w.stripe.subscriptions.get("sub_1")!.items.data.forEach((item, index) => {
    item.price = { id: item.price.id, lookup_key: null, metadata: { piece: index ? "liveTracking" : "base", tier: "growth" } };
  });
  await w.receive(w.event("invoice.paid", invoiceOf("sub_1")));
  assert.equal(w.plan().tier, "growth");
  assert.equal(w.plan().options.liveTracking, true);
  assert.deepEqual(await changeSubscription(w.gateway, actor, choice, w.db as never), { changed: false });
});

test("STRIPE-1 : suspendue pendant le prélèvement, refusé, puis rétablie → lecture seule, pas d'accès gratuit", async () => {
  const w = await pendingWorld({ createdAt: "2026-11-01T08:00:00Z" });
  w.company().status = "SUSPENDED";
  w.sepa("sub_1", "failed");
  await w.receive(w.event("invoice.payment_failed", invoiceOf("sub_1")));
  assert.equal(w.company().status, "SUSPENDED");
  w.company().status = "ACTIVE";
  assert.equal(w.readOnly(), "SUBSCRIPTION_ENDED");
});

test("STRIPE-1 : offre de l'équipe, avant ou pendant le prélèvement → gardée si la banque refuse", async () => {
  const manual = { tier: "start", options: allOptions(true), billing: { source: "manual", mode: "live", stripeCustomerId: "cus_live", stripeSubscriptionId: "sub_0", subscriptionStatus: "canceled", endedAt: null } };
  const before = world({ status: "ACTIVE", plan: manual });
  before.stripe.subscriptions.set("sub_0", sub("sub_0", "canceled"));
  before.stripe.paid.add("sub_0");
  // Événement en retard de l'ancien abonnement : l'offre de l'équipe reste.
  await before.receive(before.event("invoice.payment_failed", invoiceOf("sub_0")));
  assert.deepEqual([before.plan().billing.source, before.readOnly()], ["manual", null]);
  before.sepa("sub_1", "processing");
  await before.receive(before.event("customer.subscription.created", sub("sub_1", "active")));
  before.sepa("sub_1", "failed");
  await before.receive(before.event("invoice.payment_failed", invoiceOf("sub_1")));
  assert.deepEqual([before.plan().options, before.plan().billing.source], [allOptions(true), "manual"]);

  const during = await pendingWorld({ createdAt: "2026-11-01T08:00:00Z" });
  await saveCompanyPlan("A", { tier: "start", options: { shops: true } }, { userId: "root", source: "manual" }, during.db);
  during.sepa("sub_1", "failed");
  await during.receive(during.event("invoice.payment_failed", invoiceOf("sub_1")));
  assert.deepEqual([during.readOnly(), during.plan().options.shops, during.plan().billing.source], [null, true, "manual"]);
});

test("STRIPE-1 : annulé pendant le prélèvement → second paiement refusé ; encaissé après coup → équipe prévenue", async () => {
  const w = await pendingWorld();
  w.stripe.subscriptions.get("sub_1")!.status = "canceled";
  await w.receive(w.event("customer.subscription.deleted", sub("sub_1", "canceled")));
  assert.equal(w.company().status, "TRIAL");
  await assert.rejects(w.pay(), code("PAYMENT_PENDING"));
  w.sepa("sub_1", "paid");
  w.stripe.subscriptions.get("sub_1")!.status = "canceled";
  assert.deepEqual(await w.receive(w.event("invoice.paid", invoiceOf("sub_1"))), { outcome: "ignored", reason: "PAID_AFTER_END" });
  assert.equal(w.incidents.length, 1);
  assert.deepEqual([w.company().status, w.plan().options], ["TRIAL", allOptions(true)]);
});

test("STRIPE-1 : payé pendant l'annulation → aucune seconde page ; facture oubliée par une panne → annulée au passage suivant", async () => {
  const w = world();
  await w.pay();
  w.stripe.subscriptions.set("sub_1", sub("sub_1", "incomplete", { customer: "cus_new1" }));
  const { cancel } = w.stripe.client.subscriptions;
  w.stripe.client.subscriptions.cancel = async (id, params) => ({ ...(await cancel(id, params)), latest_invoice: { id: "in_sub_1", status: "paid" } });
  const log = console.error;
  console.error = () => {};
  try {
    await assert.rejects(w.pay(), code("PAYMENT_ALREADY_MADE"));
  } finally {
    console.error = log;
  }
  assert.equal(w.stripe.sessions.length, 1);

  const later = world();
  await later.pay();
  later.stripe.subscriptions.set("sub_1", sub("sub_1", "canceled", { customer: "cus_new1" }));
  await later.pay();
  assert.ok(later.stripe.calls.includes("void:in_sub_1"));
});

test("STRIPE-1 : refus vu en « incomplete », ou première facture annulée → accès refermé", async () => {
  for (const [status, invoice, payment] of [["incomplete", "open", "requires_payment_method"], ["active", "void", "canceled"]] as const) {
    const w = await pendingWorld({ createdAt: "2026-11-01T08:00:00Z" });
    w.stripe.payments.set("in_sub_1", [payment as "requires_payment_method"]);
    w.stripe.subscriptions.set("sub_1", sub("sub_1", status, { latest_invoice: { id: "in_sub_1", status: invoice } }));
    await w.receive(w.event("customer.subscription.updated", sub("sub_1", status)));
    assert.equal(w.readOnly(), "TRIAL_ENDED", status);
  }
});

test("STRIPE-1 : client supprimé dans Stripe → un nouveau est créé, le paiement reste possible", async () => {
  const w = world({ plan: { tier: "start", options: allOptions(true), billing: { source: "default", mode: "live", stripeCustomerId: "cus_perdu" } } });
  const { create } = w.stripe.client.checkout.sessions;
  w.stripe.client.checkout.sessions.create = async (params) => {
    if (params.customer === "cus_perdu") throw Object.assign(new Error("No such customer"), { type: "StripeInvalidRequestError", code: "resource_missing", param: "customer" });
    return create(params);
  };
  await w.pay();
  assert.equal(w.plan().billing.stripeCustomerId, "cus_new1");
});

test("STRIPE-1 : la clé dit elle-même à quel compte elle appartient, sans droit de lecture du compte", () => {
  // Clés assemblées ici, fausses, pour ne pas ressembler à un secret dans le dépôt.
  const key = (kind: string, account: string) => [kind, "live", `5${account}FAUX`].join("_");
  const annona = ANNONA_STRIPE_ACCOUNT.replace("acct_", "");
  assert.equal(stripeKeyAccount(key("rk", annona)), ANNONA_STRIPE_ACCOUNT);
  assert.equal(stripeKeyAccount(key("sk", annona)), ANNONA_STRIPE_ACCOUNT);
  assert.notEqual(stripeKeyAccount(key("rk", "1AutreCompte0000")), ANNONA_STRIPE_ACCOUNT);
  for (const unknown of [LIVE, TEST, "", key("rk", "trop-court")]) assert.equal(stripeKeyAccount(unknown), null);
});
