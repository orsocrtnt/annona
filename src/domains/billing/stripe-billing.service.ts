/**
 * STRIPE-1 (PLA-05, étape 3) — paiement de l'abonnement (Stripe Checkout, mode `subscription`), portail client
 * et changement d'options. Une ligne par morceau ; `companyId` dans les `metadata` du client et de
 * l'abonnement (le webhook retrouve le fournisseur sans migration) ; numéro de TVA intracommunautaire
 * demandé. Pas de TVA (franchise) : mention légale en pied de chaque facture, régime dans `subscription-vat.ts`.
 *
 * Le client Stripe est injecté (interface réduite) : aucune dépendance au SDK ici. Il vient avec son mode (test
 * ou réel) : les identifiants de l'autre mode ne sont jamais envoyés à Stripe. L'interrupteur `checkoutOpen` ne
 * ferme que les nouveaux abonnements ; portail et changement d'offre restent ouverts à qui paie déjà.
 */
import { prisma } from "@/services/prisma/client";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";
import { isDemoCompanyId } from "@/lib/demo/demo-constants";
import { getCompanyPlan, saveCompanyPlan, type CompanyPlanDb } from "@/domains/company/company-plan.service";
import { billingForMode, hasOngoingSubscription, type BillingMode, type PlanBilling, type PlanChoice } from "@/domains/company/plan";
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
import { reportOperationalIncident } from "@/lib/operations/incident-reporter";
import { readSubscriptionState, type StripeSubscriptionReader } from "@/domains/billing/stripe-subscription-state";

type StripeList<T> = Promise<{ data: T[] }>;

export interface StripeBillingClient extends StripeSubscriptionReader {
  customers: {
    create(params: { name?: string; email?: string; metadata: Record<string, string> }): Promise<{ id: string }>;
  };
  invoices: StripeSubscriptionReader["invoices"] & { voidInvoice(id: string): Promise<unknown> };
  prices: {
    list(params: { lookup_keys: string[]; active: boolean; limit: number }): Promise<{ data: Array<{ id: string; lookup_key: string | null }> }>;
  };
  taxRates: {
    list(params: { active: boolean; limit: number }): Promise<{ data: Array<{ id: string; metadata: Record<string, string> | null }> }>;
  };
  checkout: {
    sessions: {
      create(params: Record<string, unknown>): Promise<{ id: string; url: string | null }>;
      list(params: { customer: string; status: "open"; limit: number }): StripeList<{ id: string }>;
      expire(id: string): Promise<unknown>;
    };
  };
  billingPortal: {
    sessions: { create(params: { customer: string; return_url: string; configuration?: string }): Promise<{ url: string }> };
    configurations: { list(params: { active: boolean; limit: number }): Promise<{ data: Array<{ id: string; metadata: Record<string, string> | null }> }> };
  };
  subscriptions: StripeSubscriptionReader["subscriptions"] & {
    list(params: { customer: string; status: "all"; limit: number }): StripeList<{ id: string; status: string }>;
    cancel(id: string, params: { expand: string[] }): Promise<StripeSubscriptionLike>;
    update(id: string, params: Record<string, unknown>): Promise<StripeSubscriptionLike>;
  };
}

/** Client Stripe du serveur, son mode et l'interrupteur des nouveaux abonnements (`stripe-config.ts`). */
export interface StripeBilling {
  client: StripeBillingClient;
  mode: BillingMode;
  checkoutOpen: boolean;
}

type BillingDb = CompanyPlanDb;
const defaultDb = () => prisma as unknown as BillingDb;

const notConfigured = () => new DomainRuleError(503, "Le paiement en ligne n'est pas encore ouvert.", "BILLING_UNAVAILABLE");

/** Moyens de paiement proposés, parmi ceux activés dans le compte Stripe (décision d'Orso du 29 décembre 2026). */
export const CHECKOUT_PAYMENT_METHODS = ["card", "sepa_debit"] as const;

/** Erreur du SDK Stripe (`StripeConnectionError`, `StripeAuthenticationError`…), reconnue sans l'importer. */
const isStripeError = (error: unknown): error is Error & { type: string; code?: string; requestId?: string } =>
  error instanceof Error && typeof (error as { type?: unknown }).type === "string" && (error as unknown as { type: string }).type.startsWith("Stripe");

/** Panne ou refus de Stripe : message clair à l'écran, et seulement le type de l'erreur dans le journal. */
async function withStripe<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isStripeError(error)) throw error;
    console.error("[Stripe]", error.type, error.code ?? "", error.requestId ?? "");
    throw new DomainRuleError(503, "Le service de paiement ne répond pas. Réessayez dans quelques minutes.", "BILLING_PROVIDER_ERROR");
  }
}

/** Abonnement réel et serveur en mode test (poste de développement) : on n'y touche pas. */
function assertSameWorld(billing: PlanBilling, mode: BillingMode) {
  if (billing.mode === "live" && mode === "test") {
    throw new DomainRuleError(409, "Cette entreprise a un abonnement réel : il ne se modifie pas en mode test.", "BILLING_LIVE_COMPANY");
  }
}

async function currentBilling(companyId: string, mode: BillingMode, db: BillingDb): Promise<PlanBilling> {
  const { billing } = await getCompanyPlan(companyId, db);
  assertSameWorld(billing, mode);
  return billingForMode(billing, mode);
}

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

/** Client Stripe de l'entreprise dans ce mode, créé au premier paiement (identifiant gardé dans l'offre). */
async function ensureCustomer({ client, mode }: StripeBilling, actor: BillingActor, db: BillingDb, lostId?: string): Promise<string> {
  const { stripeCustomerId } = await currentBilling(actor.companyId, mode, db);
  if (stripeCustomerId && stripeCustomerId !== lostId) return stripeCustomerId;
  const company = await db.company.findUnique({ where: { id: actor.companyId }, select: { name: true, legalName: true, email: true } });
  const customer = await client.customers.create({
    name: company?.legalName || company?.name || undefined,
    email: company?.email || actor.email || undefined,
    metadata: { companyId: actor.companyId },
  });
  const saved = await saveCompanyPlan(
    actor.companyId,
    ({ billing }) => {
      assertSameWorld(billing, mode);
      const current = billingForMode(billing, mode);
      // Deux onglets au même instant : le premier client enregistré sert aux deux, l'autre reste sans abonnement.
      return current.stripeCustomerId && current.stripeCustomerId !== lostId ? null : { billing: { ...current, mode, stripeCustomerId: customer.id } };
    },
    { userId: actor.userId, source: "manual" },
    db
  );
  return saved.billing.stripeCustomerId!;
}

const subscriptionExists = () => new DomainRuleError(409, "Un abonnement existe déjà : changez vos options depuis l'écran Abonnement.", "SUBSCRIPTION_EXISTS");
const paymentPending = () => new DomainRuleError(409, "Un prélèvement est déjà en cours pour votre abonnement : attendez son résultat avant de payer à nouveau ou de changer d'offre.", "PAYMENT_PENDING");

/**
 * Refuse un second paiement d'après Stripe lui-même (le webhook peut être en retard). Un abonnement jamais payé
 * et sans prélèvement en route est annulé, facture comprise : il ne pourra plus rien débiter.
 */
async function clearUnpaidSubscriptions(client: StripeBillingClient, customer: string): Promise<void> {
  const { data } = await client.subscriptions.list({ customer, status: "all", limit: 100 });
  for (const { id, status } of data) {
    if (status === "incomplete_expired") continue;
    const state = await readSubscriptionState(client, id);
    // Même annulé : un prélèvement déjà parti peut encore être encaissé.
    if (state.processing && !state.everPaid) throw paymentPending();
    const canceled = state.subscription.status === "canceled";
    if (state.everPaid) {
      if (canceled) continue;
      throw subscriptionExists();
    }
    const { latest_invoice: invoice } = canceled ? state.subscription : await client.subscriptions.cancel(id, { expand: ["latest_invoice"] });
    if (invoice && typeof invoice === "object" && invoice.status === "paid") {
      // Payé dans l'autre onglet entre la lecture et l'annulation.
      await reportOperationalIncident({
        source: "stripe.checkout",
        fingerprint: `stripe-paid-after-end:${id}`,
        summary: "Abonnement payé au moment où il était annulé : à rembourser dans Stripe",
        severity: "error",
        context: { subscription: id },
      });
      throw new DomainRuleError(409, "Un paiement vient d'aboutir dans une autre page. Ne payez pas à nouveau : écrivez-nous, nous réglons cela.", "PAYMENT_ALREADY_MADE");
    }
    if (invoice && typeof invoice === "object" && (invoice.status === "open" || invoice.status === "uncollectible")) await client.invoices.voidInvoice(invoice.id);
  }
}

export async function createCheckoutSession(
  stripe: StripeBilling | null,
  actor: BillingActor,
  choice: PlanChoice,
  appUrl: string,
  db: BillingDb = defaultDb(),
  vatRegime: SubscriptionVatRegime = SUBSCRIPTION_VAT_REGIME,
  terms: Terms = TERMS
): Promise<{ url: string }> {
  if (!stripe) throw notConfigured();
  if (isDemoCompanyId(actor.companyId)) throw new DomainRuleError(403, "Pas de paiement depuis une démo.", "DEMO_READ_ONLY");
  const billing = await currentBilling(actor.companyId, stripe.mode, db);
  if (hasOngoingSubscription(billing)) throw billing.paymentPendingAt ? paymentPending() : subscriptionExists();
  if (!stripe.checkoutOpen) {
    throw new DomainRuleError(503, "Le paiement en ligne n'est pas encore ouvert. Pour choisir une offre, écrivez-nous.", "BILLING_CHECKOUT_CLOSED");
  }
  const { client } = stripe;
  const keys = choiceLookupKeys(choice);
  const openPage = async (customer: string): Promise<string> => {
    const [prices, taxParams] = await Promise.all([priceIds(client, keys), subscriptionTaxParams(client, vatRegime)]);
    await clearUnpaidSubscriptions(client, customer);
    const session = await client.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: actor.companyId,
      metadata: { companyId: actor.companyId },
      subscription_data: { metadata: { companyId: actor.companyId }, ...taxParams },
      line_items: keys.map((key) => ({ price: prices.get(key)!, quantity: 1 })),
      // Filtre sur les moyens activés dans le compte : SEPA pas encore activé, la carte reste proposée.
      allowed_payment_method_types: [...CHECKOUT_PAYMENT_METHODS],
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
    // Deux onglets : seule la dernière page de paiement reste valable. Puis on vérifie que l'autre n'a pas été
    // payée entre-temps. En cas d'erreur ici, l'adresse n'est pas rendue : personne ne peut payer cette page.
    const { data: open } = await client.checkout.sessions.list({ customer, status: "open", limit: 100 });
    for (const other of open) if (other.id !== session.id) await client.checkout.sessions.expire(other.id);
    await clearUnpaidSubscriptions(client, customer);
    return session.url;
  };
  const url = await withStripe(async () => {
    const customer = await ensureCustomer(stripe, actor, db);
    try {
      return await openPage(customer);
    } catch (error) {
      // Client supprimé dans Stripe : on en crée un autre, sinon cette entreprise ne pourrait plus jamais payer.
      const { code, param } = error as { code?: unknown; param?: unknown };
      if (code !== "resource_missing" || param !== "customer") throw error;
      return openPage(await ensureCustomer(stripe, actor, db, customer));
    }
  });
  // Case « J'accepte les CGV » contrôlée par la route : gardée avant d'envoyer le gérant payer.
  await recordTermsAcceptance(db, { companyId: actor.companyId, userId: actor.userId, document: "cgv", terms });
  return { url };
}

export async function createPortalSession(stripe: StripeBilling | null, actor: BillingActor, appUrl: string, db: BillingDb = defaultDb()) {
  if (!stripe) throw notConfigured();
  const { stripeCustomerId: customer } = await currentBilling(actor.companyId, stripe.mode, db);
  if (!customer) throw new DomainRuleError(409, "Aucun abonnement payé en ligne pour l'instant.", "NO_SUBSCRIPTION");
  return withStripe(async () => {
    // Configuration du portail créée par `npm run stripe:sync` (sinon celle par défaut du compte Stripe).
    const { data } = await stripe.client.billingPortal.configurations.list({ active: true, limit: 100 });
    const configuration = data.find((candidate) => candidate.metadata?.annona === STRIPE_PORTAL_KEY)?.id;
    return stripe.client.billingPortal.sessions.create({
      customer,
      return_url: `${appUrl}/settings/subscription`,
      ...(configuration ? { configuration } : {}),
    });
  });
}

/**
 * Changement de palier ou d'options d'un abonnement en cours : lignes ajoutées ou retirées, prorata calculé
 * par Stripe. L'offre de l'entreprise se met à jour au retour du webhook (`customer.subscription.updated`).
 */
export async function changeSubscription(stripe: StripeBilling | null, actor: BillingActor, choice: PlanChoice, db: BillingDb = defaultDb()) {
  if (!stripe) throw notConfigured();
  const billing = await currentBilling(actor.companyId, stripe.mode, db);
  const subscriptionId = billing.stripeSubscriptionId;
  if (!subscriptionId || !hasOngoingSubscription(billing)) throw new DomainRuleError(409, "Aucun abonnement en cours.", "NO_SUBSCRIPTION");
  const { client } = stripe;
  return withStripe(async () => {
    const { subscription, access } = await readSubscriptionState(client, subscriptionId);
    // Rien d'encaissé : pas d'options en plus avant le premier paiement.
    if (access === "pending") throw paymentPending();
    if (access !== "open") throw new DomainRuleError(409, "Aucun abonnement en cours.", "NO_SUBSCRIPTION");
    const prices = await priceIds(client, choiceLookupKeys(choice));
    const items = subscriptionItemChanges(subscription.items.data, choice, prices);
    if (items.length === 0) return { changed: false };
    await client.subscriptions.update(subscriptionId, { items, proration_behavior: "create_prorations", metadata: { companyId: actor.companyId } });
    return { changed: true };
  });
}
