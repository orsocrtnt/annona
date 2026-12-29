/**
 * STRIPE-1 (PLA-05, étape 3) — webhook Stripe avec des événements simulés (aucun appel réseau) : palier et
 * options recalculés à partir des lignes de l'abonnement, entreprise activée, idempotence, ordre des
 * événements, résiliation, échec de paiement sans coupure. Mode réel, SEPA et double paiement : `stripe1-live.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { handleStripeEvent, type StripeEventLike, type StripeWebhookDb, type StripeWebhookDeps } from "../src/domains/billing/stripe-webhook.service";
import { createCheckoutSession, type StripeBilling, type StripeBillingClient } from "../src/domains/billing/stripe-billing.service";
import { STRIPE_VAT_RATE_KEY, planFromSubscription, subscriptionItemChanges, type StripeSubscriptionLike } from "../src/domains/billing/stripe-plan";
import { allOptions, readCompanyPlan, stripeLookupKey, type PlanOptionKey, type PlanTier } from "../src/domains/company/plan";
import { saveCompanyPlan } from "../src/domains/company/company-plan.service";
import { readOnlyState } from "../src/domains/company/read-only";
import { SUBSCRIPTION_VAT_REGIME, subscriptionVatWording } from "../src/domains/billing/subscription-vat";
import { planChoiceSchema } from "../src/lib/billing/billing-request";
import { readStripeConfig, stripeKeyMode } from "../src/lib/billing/stripe-config";
import { isOriginCheckExempt } from "../src/lib/security/origin-check";
import { createFakeStripe } from "./helpers/fake-stripe";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;

function subscription(id: string, tier: PlanTier, options: PlanOptionKey[], extra: Partial<StripeSubscriptionLike> = {}): StripeSubscriptionLike {
  const lookups = [stripeLookupKey("base", tier), ...options.map((key) => stripeLookupKey(key, tier))];
  return {
    id,
    status: "active",
    customer: "cus_A",
    metadata: { companyId: "A" },
    items: { data: lookups.map((lookup, index) => ({ id: `si_${index}_${lookup}`, price: { id: `price_${lookup}`, lookup_key: lookup }, current_period_end: 1_798_000_000 })) },
    ...extra,
  };
}

function event(id: string, type: string, object: unknown, created: number): StripeEventLike {
  return { id, type, created, data: { object } };
}

function fixture(status = "TRIAL") {
  const tables: Record<string, Row[]> = {
    company: [
      { id: "A", name: "Fournisseur A", status, settings: { units: ["kg"] }, updatedAt: new Date("2026-12-01T00:00:00Z") },
      { id: "B", name: "Fournisseur B", status: "ACTIVE", settings: {}, updatedAt: new Date("2026-12-01T00:00:00Z") },
    ],
    auditLog: [],
  };
  const db = createMemoryDb(tables) as unknown as StripeWebhookDb;
  const stripe = createFakeStripe();
  const deps = { db, mode: "test" as const, stripe: stripe.client, now: new Date("2026-12-21T10:00:00Z") };
  /** Reçoit un événement ; l'abonnement qu'il porte devient l'état chez Stripe (`active` : payé). */
  const deliver = (evt: StripeEventLike, with_: StripeWebhookDeps = deps) => {
    const object = evt.data.object as StripeSubscriptionLike;
    if (evt.type.startsWith("customer.subscription.")) remote.set(object.id, object);
    return handleStripeEvent(evt, with_);
  };
  const remote = {
    set(id: string, value: StripeSubscriptionLike) {
      stripe.subscriptions.set(id, value);
      if (value.status === "active") stripe.paid.add(id);
    },
  };
  const plan = (id = "A") => readCompanyPlan(tables.company!.find((row) => row.id === id)!.settings);
  const company = (id = "A") => tables.company!.find((row) => row.id === id)!;
  return { tables, db, remote, stripe, deps, deliver, plan, company };
}

test("STRIPE-1 PLA-05 : paiement terminé → palier et options tirés des lignes de l'abonnement, entreprise active", async () => {
  const { remote, deps, deliver, plan, company } = fixture();
  remote.set("sub_1", subscription("sub_1", "growth", ["autoRounds", "liveTracking"]));
  const session = { mode: "subscription", subscription: "sub_1", customer: "cus_A", client_reference_id: "A", metadata: { companyId: "A" } };
  const result = await deliver(event("evt_1", "checkout.session.completed", session, 1_000), deps);
  assert.deepEqual(result, { outcome: "applied", companyId: "A" });
  const after = plan();
  assert.equal(after.tier, "growth");
  assert.deepEqual(after.options, { ...allOptions(false), autoRounds: true, liveTracking: true });
  assert.equal(after.billing.source, "stripe");
  assert.equal(after.billing.stripeCustomerId, "cus_A");
  assert.equal(after.billing.stripeSubscriptionId, "sub_1");
  assert.equal(after.billing.subscriptionStatus, "active");
  assert.equal(after.billing.currentPeriodEnd, new Date(1_798_000_000 * 1000).toISOString());
  assert.equal(company().status, "ACTIVE", "essai → active après paiement");
  assert.deepEqual((company().settings as Row).units, ["kg"], "les autres réglages sont gardés");
  // Même événement reçu deux fois : rien ne change.
  assert.deepEqual(await deliver(event("evt_1", "checkout.session.completed", session, 1_000), deps), { outcome: "duplicate", companyId: "A" });
});

test("STRIPE-1 PLA-05 : changement d'options et de palier par le portail ou l'écran Abonnement ; événement plus ancien ignoré", async () => {
  const { deps, deliver, plan } = fixture("ACTIVE");
  await deliver(event("evt_c", "customer.subscription.created", subscription("sub_1", "start", ["autoRounds"]), 1_000), deps);
  assert.deepEqual(plan().options, { ...allOptions(false), autoRounds: true });
  const updated = subscription("sub_1", "established", ["shops", "customerNotices"]);
  assert.equal((await deliver(event("evt_u2", "customer.subscription.updated", updated, 3_000), deps)).outcome, "applied");
  assert.equal(plan().tier, "established");
  assert.deepEqual(plan().options, { ...allOptions(false), shops: true, customerNotices: true });
  // Un événement arrivé en retard (créé avant le dernier appliqué) ne revient pas en arrière.
  const late = subscription("sub_1", "start", ["autoRounds"]);
  await handleStripeEvent(event("evt_u1", "customer.subscription.updated", late, 2_000), deps);
  assert.equal(plan().tier, "established");
});

test("STRIPE-1 PLA-05 : la facture électronique transmise (bientôt disponible) n'est pas ouverte par une ligne d'abonnement", async () => {
  const { deps, deliver, plan } = fixture("ACTIVE");
  await deliver(event("evt_e", "customer.subscription.created", subscription("sub_1", "start", ["einvoicing", "paymentReminders"]), 1_000), deps);
  assert.equal(plan().options.einvoicing, false);
  assert.equal(plan().options.paymentReminders, true);
});

test("STRIPE-1 PLA-05 : échec de paiement → gérant prévenu, aucune coupure ; paiement régularisé → échec effacé", async () => {
  const { deps, deliver, remote, plan, company } = fixture("ACTIVE");
  await deliver(event("evt_c", "customer.subscription.created", subscription("sub_1", "growth", ["liveTracking"]), 1_000), deps);
  const invoice = { id: "in_1", customer: "cus_A", parent: { subscription_details: { subscription: "sub_1", metadata: { companyId: "A" } } } };
  remote.set("sub_1", subscription("sub_1", "growth", ["liveTracking"], { status: "past_due" }));
  assert.equal((await deliver(event("evt_f", "invoice.payment_failed", invoice, 2_000), deps)).outcome, "applied");
  assert.equal(plan().billing.paymentFailedAt, new Date(2_000_000).toISOString());
  assert.equal(plan().billing.subscriptionStatus, "past_due");
  assert.equal(plan().options.liveTracking, true, "les fonctions restent ouvertes");
  assert.equal(company().status, "ACTIVE", "pas de suspension automatique");
  // Deuxième échec : la date du premier échec est gardée (départ du délai de grâce).
  await deliver(event("evt_f2", "invoice.payment_failed", invoice, 5_000), deps);
  assert.equal(plan().billing.paymentFailedAt, new Date(2_000_000).toISOString());
  remote.set("sub_1", subscription("sub_1", "growth", ["liveTracking"]));
  await deliver(event("evt_p", "invoice.paid", invoice, 6_000), deps);
  assert.equal(plan().billing.paymentFailedAt, null);
  // L'événement de facture n'empêche pas l'abonnement mis à jour juste après.
  const recovered = subscription("sub_1", "growth", ["liveTracking"]);
  assert.equal((await deliver(event("evt_u", "customer.subscription.updated", recovered, 6_001), deps)).outcome, "applied");
  assert.equal(plan().billing.subscriptionStatus, "active");
});

test("STRIPE-1 PLA-05 : facture sans métadonnée → fournisseur retrouvé par le client Stripe", async () => {
  const { deps, deliver, remote, stripe, plan } = fixture("ACTIVE");
  remote.set("sub_1", subscription("sub_1", "start", [], { status: "past_due", metadata: {} }));
  remote.set("sub_X", subscription("sub_X", "start", [], { status: "past_due", metadata: {}, customer: "cus_X" }));
  stripe.paid.add("sub_1");
  const withCustomer = { ...deps, retrieveCustomerCompanyId: async (id: string) => (id === "cus_A" ? "A" : null) };
  assert.equal((await deliver(event("evt_f", "invoice.payment_failed", { id: "in_1", customer: "cus_A", subscription: "sub_1" }, 2_000), withCustomer)).outcome, "applied");
  assert.ok(plan().billing.paymentFailedAt);
  assert.deepEqual(await deliver(event("evt_g", "invoice.payment_failed", { id: "in_2", customer: "cus_X", subscription: "sub_X" }, 2_000), withCustomer), { outcome: "ignored", reason: "NO_COMPANY" });
  // Facture sans abonnement (mise en service) : l'offre n'est pas touchée.
  assert.deepEqual(await deliver(event("evt_h", "invoice.payment_failed", { id: "in_3", customer: "cus_A" }, 2_000), withCustomer), { outcome: "ignored", reason: "NOT_SUBSCRIPTION" });
});

test("STRIPE-1 PLA-05 : résiliation → plus aucune option payée, entreprise ni supprimée ni suspendue", async () => {
  const { deps, deliver, plan, company } = fixture("ACTIVE");
  await deliver(event("evt_c", "customer.subscription.created", subscription("sub_1", "growth", ["autoRounds", "shops"]), 1_000), deps);
  const ended = subscription("sub_1", "growth", ["autoRounds", "shops"], { status: "canceled" });
  await deliver(event("evt_d", "customer.subscription.deleted", ended, 2_000), deps);
  assert.deepEqual(plan().options, allOptions(false));
  assert.equal(plan().billing.subscriptionStatus, "canceled");
  assert.equal(company().status, "ACTIVE");
  assert.equal(plan().billing.endedAt, new Date(2_000_000).toISOString(), "fin de l'abonnement gardée");
});

test("STRIPE-1 PLA-05 : fin d'abonnement → lecture seule, levée par un nouveau paiement réussi seulement, ou par l'équipe", async () => {
  const { db, deps, deliver, plan, company } = fixture("ACTIVE");
  const reason = () => readOnlyState(company())?.reason ?? null;
  await deliver(event("evt_1", "customer.subscription.created", subscription("sub_1", "growth", ["shops"]), 1_000), deps);
  assert.equal(reason(), null, "abonnement payé");
  // Résiliation demandée : l'abonnement reste actif jusqu'à la fin de la période payée.
  await deliver(event("evt_2", "customer.subscription.updated", subscription("sub_1", "growth", ["shops"]), 2_000), deps);
  assert.equal(reason(), null, "période déjà payée");
  await deliver(event("evt_3", "customer.subscription.deleted", subscription("sub_1", "growth", ["shops"], { status: "canceled", ended_at: 2_900 }), 3_000), deps);
  assert.equal(reason(), "SUBSCRIPTION_ENDED");
  assert.equal(plan().billing.endedAt, new Date(2_900_000).toISOString());
  // Nouvel abonnement dont le premier paiement n'aboutit pas : toujours en lecture seule.
  await deliver(event("evt_4", "customer.subscription.created", subscription("sub_2", "start", [], { status: "incomplete" }), 4_000), deps);
  assert.equal(reason(), "SUBSCRIPTION_ENDED", "paiement en attente");
  await deliver(event("evt_5", "invoice.payment_failed", { id: "in_2", customer: "cus_A", subscription: "sub_2" }, 4_100), deps);
  assert.equal(reason(), "SUBSCRIPTION_ENDED", "paiement refusé");
  await deliver(event("evt_6", "customer.subscription.updated", subscription("sub_2", "start", [], { status: "incomplete_expired" }), 4_200), deps);
  assert.equal(plan().billing.endedAt, new Date(2_900_000).toISOString(), "première date de fin gardée");
  await deliver(event("evt_7", "customer.subscription.created", subscription("sub_3", "start", ["shops"]), 5_000), deps);
  assert.equal(reason(), null, "paiement réussi");
  assert.equal(plan().billing.endedAt, null);
  // Impayé pour de bon, après les relances de Stripe ; un simple échec ne coupe rien.
  await deliver(event("evt_8", "customer.subscription.updated", subscription("sub_3", "start", ["shops"], { status: "past_due" }), 6_000), deps);
  assert.equal(reason(), null, "relances en cours");
  await deliver(event("evt_9", "customer.subscription.updated", subscription("sub_3", "start", ["shops"], { status: "unpaid" }), 7_000), deps);
  assert.equal(reason(), "SUBSCRIPTION_ENDED");
  // Geste de l'équipe Annona : une offre enregistrée à la main rouvre l'entreprise.
  await saveCompanyPlan("A", { tier: "start", options: { shops: true } }, { userId: "root", source: "manual" }, db);
  assert.equal(reason(), null);
  assert.equal(plan().billing.source, "manual");
});

test("STRIPE-1 PLA-05 : offre modifiée par l'équipe pendant un abonnement en cours → toujours « stripe »", async () => {
  const { db, deps, deliver, plan } = fixture("ACTIVE");
  await deliver(event("evt_1", "customer.subscription.created", subscription("sub_1", "start", []), 1_000), deps);
  await saveCompanyPlan("A", { options: { shops: true } }, { userId: "root", source: "manual" }, db);
  assert.equal(plan().billing.source, "stripe");
});

test("STRIPE-1 PLA-05 : suspension posée par l'équipe gardée ; fournisseur inconnu, autre entreprise et autres événements ignorés", async () => {
  const { deps, deliver, company, plan } = fixture("SUSPENDED");
  await deliver(event("evt_c", "customer.subscription.created", subscription("sub_1", "start", []), 1_000), deps);
  assert.equal(company().status, "SUSPENDED");
  const stranger = subscription("sub_9", "start", [], { metadata: { companyId: "Z" } });
  assert.deepEqual(await deliver(event("evt_z", "customer.subscription.created", stranger, 1_000), deps), { outcome: "ignored", reason: "COMPANY_NOT_FOUND" });
  const anonymous = subscription("sub_8", "start", [], { metadata: {} });
  assert.deepEqual(await deliver(event("evt_y", "customer.subscription.created", anonymous, 1_000), deps), { outcome: "ignored", reason: "NO_COMPANY" });
  assert.deepEqual(await deliver(event("evt_x", "customer.created", {}, 1_000), deps), { outcome: "ignored", reason: "UNHANDLED_TYPE" });
  assert.deepEqual(await deliver(event("evt_w", "checkout.session.completed", { mode: "payment" }, 1_000), deps), { outcome: "ignored", reason: "NOT_SUBSCRIPTION" });
  assert.equal(readCompanyPlan(company("B").settings).billing.source, "default", "l'entreprise B n'est pas touchée");
  assert.equal(plan().billing.source, "stripe");
});

test("STRIPE-1 PLA-05 : paiement initial en attente (incomplete) → options inchangées", () => {
  const pending = planFromSubscription(subscription("sub_1", "growth", ["shops"], { status: "incomplete" }));
  assert.equal(pending.options, null);
  assert.equal(pending.tier, "growth");
  assert.equal(planFromSubscription(subscription("sub_1", "growth", ["shops"], { status: "past_due" })).options?.shops, true, "délai de grâce de Stripe");
  assert.deepEqual(planFromSubscription(subscription("sub_1", "growth", ["shops"], { status: "unpaid" })).options, allOptions(false));
});

test("STRIPE-1 PLA-05 : changement d'offre → lignes gardées, retirées et ajoutées", () => {
  const current = subscription("sub_1", "start", ["autoRounds", "shops"]).items.data;
  const prices = new Map(["base", "autoRounds", "liveTracking", "shops"].flatMap((piece) =>
    (["start", "growth"] as const).map((tier) => [stripeLookupKey(piece as "base", tier), `price_${piece}_${tier}`] as [string, string])
  ));
  const sameTier = subscriptionItemChanges(current, { tier: "start", options: ["autoRounds", "liveTracking"] }, prices);
  assert.deepEqual(sameTier, [{ id: current[2]!.id, deleted: true }, { price: "price_liveTracking_start" }]);
  const nextTier = subscriptionItemChanges(current, { tier: "growth", options: ["autoRounds"] }, prices);
  assert.equal(nextTier.filter((change) => "deleted" in change).length, 3);
  assert.deepEqual(nextTier.filter((change) => "price" in change), [{ price: "price_base_growth" }, { price: "price_autoRounds_growth" }]);
  assert.deepEqual(subscriptionItemChanges(current, { tier: "start", options: ["shops", "autoRounds"] }, prices), [], "rien à changer");
  assert.throws(() => subscriptionItemChanges(current, { tier: "established", options: [] }, prices), /STRIPE_PRICE_MISSING/);
});

function checkoutStripe() {
  const sessions: Record<string, unknown>[] = [];
  let taxRateReads = 0;
  const client = {
    ...createFakeStripe().client,
    customers: { create: async () => ({ id: "cus_new" }) },
    prices: { list: async ({ lookup_keys }: { lookup_keys: string[] }) => ({ data: lookup_keys.map((key) => ({ id: `price_${key}`, lookup_key: key })) }) },
    taxRates: { list: async () => { taxRateReads += 1; return { data: [{ id: "txr_fr", metadata: { annona: STRIPE_VAT_RATE_KEY } }] }; } },
    checkout: { sessions: { create: async (params: Record<string, unknown>) => { sessions.push(params); return { id: "cs_1", url: "https://checkout.stripe.test/s" }; }, list: async () => ({ data: [] }) } },
  } as unknown as StripeBillingClient;
  const stripe: StripeBilling = { client, mode: "test", checkoutOpen: true };
  return { stripe, sessions, taxRateReads: () => taxRateReads };
}

test("STRIPE-1 PLA-05 : session Checkout en euros (sans conversion de devise), sans TVA, mention 293 B sur les factures", async () => {
  const { tables, db } = fixture();
  const { stripe, sessions, taxRateReads } = checkoutStripe();
  const result = await createCheckoutSession(stripe, { companyId: "A", userId: "u1", email: "a@example.test" }, { tier: "growth", options: ["autoRounds"] }, "http://app.test", db as never);
  assert.equal(result.url, "https://checkout.stripe.test/s");
  const params = sessions[0]!;
  assert.deepEqual(params.adaptive_pricing, { enabled: false }, "prix affichés et payés en euros");
  assert.equal(params.mode, "subscription");
  assert.deepEqual(params.allowed_payment_method_types, ["card", "sepa_debit"], "carte et prélèvement SEPA");
  assert.equal("payment_method_types" in params, false, "refusé par la version d'API du code");
  assert.deepEqual(params.tax_id_collection, { enabled: true });
  assert.deepEqual(params.subscription_data, {
    metadata: { companyId: "A" },
    invoice_settings: { footer: "TVA non applicable, art. 293 B du CGI" },
  });
  assert.equal(taxRateReads(), 0, "aucun taux de TVA cherché chez Stripe");
  assert.deepEqual(params.metadata, { companyId: "A" });
  assert.deepEqual(params.line_items, [{ price: "price_annona_base_growth", quantity: 1 }, { price: "price_annona_autoRounds_growth", quantity: 1 }]);
  assert.equal(params.success_url, "http://app.test/settings/subscription?paiement=ok");
  assert.equal(readCompanyPlan(tables.company!.find((row) => row.id === "A")!.settings).billing.stripeCustomerId, "cus_new");
  await assert.rejects(
    createCheckoutSession(stripe, { companyId: "demopool_01_company", userId: "u1", email: null }, { tier: "start", options: [] }, "http://app.test", db as never),
    (error: { status?: number }) => error.status === 403
  );
});

test("STRIPE-1 PLA-05 : seuil dépassé, un seul réglage remet la TVA de 20 % et les prix « HT »", async () => {
  const { db } = fixture();
  const { stripe, sessions } = checkoutStripe();
  await createCheckoutSession(stripe, { companyId: "A", userId: "u1", email: null }, { tier: "start", options: [] }, "http://app.test", db as never, "standard");
  assert.deepEqual(sessions[0]!.subscription_data, { metadata: { companyId: "A" }, default_tax_rates: ["txr_fr"] });
  assert.equal(SUBSCRIPTION_VAT_REGIME, "franchise");
  assert.deepEqual(subscriptionVatWording("franchise"), { perMonth: "par mois", perMonthShort: "/ mois", note: "TVA non applicable, art. 293 B du CGI" });
  assert.deepEqual(subscriptionVatWording("standard"), { perMonth: "HT par mois", perMonthShort: "HT / mois", note: "TVA 20 % en plus" });
});

test("STRIPE-1 : clé de test, choix validé, webhook signé et exempté du contrôle d'origine", () => {
  assert.equal(stripeKeyMode("sk_test_abc123"), "test");
  assert.equal(readStripeConfig({}), null);
  assert.deepEqual(readStripeConfig({ STRIPE_SECRET_KEY: "sk_test_abc123", STRIPE_WEBHOOK_SECRET: "whsec_1" }), {
    mode: "test",
    secretKey: "sk_test_abc123",
    webhookSecret: "whsec_1",
    checkoutOpen: true,
  });
  assert.deepEqual(planChoiceSchema.parse({ tier: "growth", options: ["autoRounds", "einvoicing", "autoRounds"] }), { tier: "growth", options: ["autoRounds"] });
  assert.throws(() => planChoiceSchema.parse({ tier: "growth", options: ["inconnue"] }));
  assert.equal(isOriginCheckExempt("/api/billing/webhook"), true);
  const route = readFileSync("src/app/api/billing/webhook/route.ts", "utf8");
  assert.match(route, /webhooks\.constructEvent\(payload, signature, config\.webhookSecret\)/);
  assert.match(route, /"Signature invalide\." \}, \{ status: 400 \}/);
  assert.match(route, /await request\.text\(\)/, "signature vérifiée sur le corps brut");
});
