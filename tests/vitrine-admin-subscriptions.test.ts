/** VITRINE-ADMIN (PLA-02, PLA-05) : inscriptions, essais, abonnements et revenus du super-administrateur. */
import assert from "node:assert/strict";
import test from "node:test";
import { buildSubscriptionsDashboard, getSubscriptionsDashboard, type SubscriptionCompany } from "../src/domains/admin/subscriptions.service";
import { allOptions, planMonthlyTotal } from "../src/domains/company/plan";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const LIVE = { source: "stripe", mode: "live", stripeCustomerId: "cus_secret", stripeSubscriptionId: "sub_secret", subscriptionStatus: "active" };
const company = (id: string, status: string, ageDays: number, billing?: Record<string, unknown>): SubscriptionCompany => ({
  id,
  name: id,
  status: status as SubscriptionCompany["status"],
  createdAt: daysAgo(ageDays),
  timezone: "Europe/Paris",
  settings: billing ? { plan: { tier: "start", options: { ...allOptions(false), shops: true }, billing } } : {},
});
const PRICE = planMonthlyTotal("start", ["shops"]);
const FAILED = daysAgo(1).toISOString();

const companies = [
  company("sans", "ACTIVE", 200),
  company("payee", "ACTIVE", 90, LIVE),
  company("impayee", "ACTIVE", 80, { ...LIVE, subscriptionStatus: "past_due", paymentFailedAt: FAILED }),
  company("premier-refus", "TRIAL", 20, { ...LIVE, subscriptionStatus: "incomplete", firstPaymentFailedAt: FAILED }),
  company("sepa", "ACTIVE", 25, { ...LIVE, paymentPendingAt: FAILED }),
  company("resiliee", "ACTIVE", 95, { ...LIVE, subscriptionStatus: "canceled", endedAt: FAILED }),
  company("test", "ACTIVE", 40, { ...LIVE, mode: "test" }),
  company("offerte", "ACTIVE", 60, { source: "manual" }),
  company("suspendue", "SUSPENDED", 70, LIVE),
  company("essai-neuf", "TRIAL", 0),
  company("essai-fin", "TRIAL", 25),
  company("essai-termine", "TRIAL", 45),
];

test("VITRINE-ADMIN : chaque entreprise a un seul état, ce qui demande une action en premier", () => {
  const { rows } = buildSubscriptionsDashboard(companies, NOW);
  assert.deepEqual(rows.map((row) => [row.id, row.state]), [
    ["premier-refus", "REFUSED"],
    ["impayee", "REFUSED"],
    ["essai-fin", "TRIAL"],
    ["essai-neuf", "TRIAL"],
    ["essai-termine", "TRIAL_ENDED"],
    ["sepa", "PENDING"],
    ["payee", "SUBSCRIBED"],
    ["resiliee", "ENDED"],
    ["suspendue", "SUSPENDED"],
    ["offerte", "MANUAL"],
    ["test", "TEST"],
    ["sans", "NONE"],
  ]);
  assert.deepEqual(rows.filter((row) => row.daysLeft !== null).map((row) => [row.id, row.daysLeft]), [["essai-fin", 5], ["essai-neuf", 30]]);
  assert.deepEqual([rows.find((row) => row.id === "payee")!.tierLabel, rows.find((row) => row.id === "essai-neuf")!.tierLabel], ["Départ", null]);
});

test("VITRINE-ADMIN : seuls les abonnements réels payés entrent dans le revenu ; un impayé est compté à part", () => {
  const view = buildSubscriptionsDashboard(companies, NOW);
  assert.equal(view.monthlyEuros, PRICE, "ni test, ni prélèvement en cours, ni refusé, ni résilié, ni suspendu");
  assert.equal(view.activeSubscriptions, 2, "payée et impayée ; un premier paiement refusé n'est pas un abonnement");
  assert.deepEqual(view.refused, { count: 2, monthlyEuros: PRICE });
  assert.deepEqual(view.trials, { running: 2, endingWithin7Days: 1, endedWithoutPlan: 1 });
});

test("VITRINE-ADMIN : inscriptions par jour à l'heure de Paris, 30 jours", () => {
  const late = { ...company("nuit", "TRIAL", 0), createdAt: new Date("2026-12-29T23:30:00.000Z") }; // 0 h 30 à Paris le 30
  const view = buildSubscriptionsDashboard([late, company("vieux", "ACTIVE", 30)], NOW);
  assert.equal(view.series.length, 30);
  assert.deepEqual(view.series.at(-1), { day: "2026-12-30", signups: 1 });
  assert.equal(view.signupsLast30Days, 1);
});

test("VITRINE-ADMIN : démos publiques écartées, aucun identifiant Stripe dans la réponse", async () => {
  let where: unknown;
  const db = { company: { findMany: async (args: Record<string, unknown>) => ((where = args.where), companies) } };
  const view = await getSubscriptionsDashboard({ db, now: NOW });
  assert.deepEqual(where, { NOT: { id: { startsWith: "demopool_" } } });
  assert.doesNotMatch(JSON.stringify(view), /cus_secret|sub_secret|settings/);
});
