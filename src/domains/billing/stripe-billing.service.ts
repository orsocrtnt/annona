/**
 * STRIPE-1 (PLA-05, étape 3) — paiement de l'abonnement (Stripe Checkout, mode `subscription`), portail client
 * et changement d'options. Une ligne par morceau ; `companyId` dans les `metadata` du client et de
 * l'abonnement (le webhook retrouve le fournisseur sans migration) ; numéro de TVA intracommunautaire
 * demandé. Pas de TVA (franchise) : mention légale en pied de chaque facture, régime dans `subscription-vat.ts`.
 *
 * Le client Stripe est injecté (interface réduite) : aucune dépendance au SDK ici.
 */
import { prisma } from "@/services/prisma/client";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";
import { isDemoCompanyId } from "@/lib/demo/demo-constants";
import { getCompanyPlan, saveCompanyPlan, type CompanyPlanDb } from "@/domains/company/company-plan.service";
import type { PlanChoice } from "@/domains/company/plan";
import { TERMS, type Terms } from "@/domains/legal/terms";
import { recordTermsAcceptance } from "@/domains/legal/terms-acceptance.service";
import { SUBSCRIPTION_VAT_REGIME, VAT_EXEMPTION_NOTE, type SubscriptionVatRegime } from "@/domains/billing/subscription-vat";
import {
  STRIPE_PORTAL_KEY,
  STRIPE_VAT_RATE_KEY,
  choiceLookupKeys,
  subscriptionItemChanges,
  type StripeSubscriptionLike,
} from "@/domains/billing/stripe-plan";

export interface StripeBillingClient {
  customers: {
    create(params: { name?: string; email?: string; metadata: Record<string, string> }): Promise<{ id: string }>;
  };
  prices: {
    list(params: { lookup_keys: string[]; active: boolean; limit: number }): Promise<{ data: Array<{ id: string; lookup_key: string | null }> }>;
  };
  taxRates: {
    list(params: { active: boolean; limit: number }): Promise<{ data: Array<{ id: string; metadata: Record<string, string> | null }> }>;
  };
  checkout: {
    sessions: { create(params: Record<string, unknown>): Promise<{ url: string | null }> };
  };
  billingPortal: {
    sessions: { create(params: { customer: string; return_url: string; configuration?: string }): Promise<{ url: string }> };
    configurations: { list(params: { active: boolean; limit: number }): Promise<{ data: Array<{ id: string; metadata: Record<string, string> | null }> }> };
  };
  subscriptions: {
    retrieve(id: string): Promise<StripeSubscriptionLike>;
    update(id: string, params: Record<string, unknown>): Promise<StripeSubscriptionLike>;
  };
}

type BillingDb = CompanyPlanDb;
const defaultDb = () => prisma as unknown as BillingDb;

const notConfigured = () => new DomainRuleError(503, "Le paiement en ligne n'est pas encore ouvert.", "BILLING_UNAVAILABLE");

async function priceIds(stripe: StripeBillingClient, keys: string[]): Promise<Map<string, string>> {
  const { data } = await stripe.prices.list({ lookup_keys: keys, active: true, limit: 100 });
  const map = new Map(data.filter((price) => price.lookup_key).map((price) => [price.lookup_key!, price.id]));
  const missing = keys.filter((key) => !map.has(key));
  if (missing.length) throw new DomainRuleError(503, "Le catalogue des offres n'est pas prêt. Réessayez plus tard.", "BILLING_CATALOG_MISSING", { missing });
  return map;
}

async function vatRateId(stripe: StripeBillingClient): Promise<string> {
  const { data } = await stripe.taxRates.list({ active: true, limit: 100 });
  const rate = data.find((candidate) => candidate.metadata?.annona === STRIPE_VAT_RATE_KEY);
  if (!rate) throw new DomainRuleError(503, "Le catalogue des offres n'est pas prêt. Réessayez plus tard.", "BILLING_VAT_MISSING");
  return rate.id;
}

/**
 * Réglage de TVA d'un nouvel abonnement. Le pied de page posé sur l'abonnement est repris par la première
 * facture et par les suivantes (vérifié en mode test le 23 décembre 2026).
 */
async function subscriptionTaxParams(stripe: StripeBillingClient, regime: SubscriptionVatRegime): Promise<Record<string, unknown>> {
  if (regime === "franchise") return { invoice_settings: { footer: VAT_EXEMPTION_NOTE } };
  return { default_tax_rates: [await vatRateId(stripe)] };
}

export interface BillingActor {
  companyId: string;
  userId: string;
  email: string | null;
}

/** Client Stripe de l'entreprise, créé au premier paiement (identifiant gardé dans l'offre). */
async function ensureCustomer(stripe: StripeBillingClient, actor: BillingActor, db: BillingDb): Promise<string> {
  const plan = await getCompanyPlan(actor.companyId, db);
  if (plan.billing.stripeCustomerId) return plan.billing.stripeCustomerId;
  const company = await db.company.findUnique({ where: { id: actor.companyId }, select: { name: true, legalName: true, email: true } });
  const customer = await stripe.customers.create({
    name: company?.legalName || company?.name || undefined,
    email: company?.email || actor.email || undefined,
    metadata: { companyId: actor.companyId },
  });
  await saveCompanyPlan(actor.companyId, { billing: { source: plan.billing.source, stripeCustomerId: customer.id } }, { userId: actor.userId, source: "manual" }, db);
  return customer.id;
}

export async function createCheckoutSession(
  stripe: StripeBillingClient | null,
  actor: BillingActor,
  choice: PlanChoice,
  appUrl: string,
  db: BillingDb = defaultDb(),
  vatRegime: SubscriptionVatRegime = SUBSCRIPTION_VAT_REGIME,
  terms: Terms = TERMS
): Promise<{ url: string }> {
  if (!stripe) throw notConfigured();
  if (isDemoCompanyId(actor.companyId)) throw new DomainRuleError(403, "Pas de paiement depuis une démo.", "DEMO_READ_ONLY");
  const plan = await getCompanyPlan(actor.companyId, db);
  if (plan.billing.stripeSubscriptionId && plan.billing.subscriptionStatus !== "canceled") {
    throw new DomainRuleError(409, "Un abonnement existe déjà : changez vos options depuis l'écran Abonnement.", "SUBSCRIPTION_EXISTS");
  }
  const keys = choiceLookupKeys(choice);
  const [prices, taxParams, customer] = await Promise.all([priceIds(stripe, keys), subscriptionTaxParams(stripe, vatRegime), ensureCustomer(stripe, actor, db)]);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: actor.companyId,
    metadata: { companyId: actor.companyId },
    subscription_data: { metadata: { companyId: actor.companyId }, ...taxParams },
    line_items: keys.map((key) => ({ price: prices.get(key)!, quantity: 1 })),
    tax_id_collection: { enabled: true },
    // Prix en euros (PLA-05) : sans cela, Stripe convertit le total dans la devise supposée du visiteur (vu en dollars le 21 décembre).
    adaptive_pricing: { enabled: false },
    customer_update: { name: "auto", address: "auto" },
    billing_address_collection: "required",
    locale: "fr",
    success_url: `${appUrl}/settings/subscription?paiement=ok`,
    cancel_url: `${appUrl}/settings/subscription?paiement=annule`,
  });
  if (!session.url) throw new Error("STRIPE_CHECKOUT_NO_URL");
  // Case « J'accepte les CGV » contrôlée par la route : gardée avant d'envoyer le gérant payer.
  await recordTermsAcceptance(db, { companyId: actor.companyId, userId: actor.userId, document: "cgv", terms });
  return { url: session.url };
}

export async function createPortalSession(stripe: StripeBillingClient | null, actor: BillingActor, appUrl: string, db: BillingDb = defaultDb()) {
  if (!stripe) throw notConfigured();
  const plan = await getCompanyPlan(actor.companyId, db);
  if (!plan.billing.stripeCustomerId) throw new DomainRuleError(409, "Aucun abonnement payé en ligne pour l'instant.", "NO_SUBSCRIPTION");
  // Configuration du portail créée par `npm run stripe:sync` (sinon celle par défaut du compte Stripe).
  const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const configuration = data.find((candidate) => candidate.metadata?.annona === STRIPE_PORTAL_KEY)?.id;
  return stripe.billingPortal.sessions.create({
    customer: plan.billing.stripeCustomerId,
    return_url: `${appUrl}/settings/subscription`,
    ...(configuration ? { configuration } : {}),
  });
}

/**
 * Changement de palier ou d'options d'un abonnement en cours : lignes ajoutées ou retirées, prorata calculé
 * par Stripe. L'offre de l'entreprise se met à jour au retour du webhook (`customer.subscription.updated`).
 */
export async function changeSubscription(stripe: StripeBillingClient | null, actor: BillingActor, choice: PlanChoice, db: BillingDb = defaultDb()) {
  if (!stripe) throw notConfigured();
  const plan = await getCompanyPlan(actor.companyId, db);
  const subscriptionId = plan.billing.stripeSubscriptionId;
  if (!subscriptionId || plan.billing.subscriptionStatus === "canceled") {
    throw new DomainRuleError(409, "Aucun abonnement en cours.", "NO_SUBSCRIPTION");
  }
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const prices = await priceIds(stripe, choiceLookupKeys(choice));
  const items = subscriptionItemChanges(subscription.items.data, choice, prices);
  if (items.length === 0) return { changed: false };
  await stripe.subscriptions.update(subscriptionId, { items, proration_behavior: "create_prorations", metadata: { companyId: actor.companyId } });
  return { changed: true };
}
