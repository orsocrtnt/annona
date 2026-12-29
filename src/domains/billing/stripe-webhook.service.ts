/**
 * STRIPE-1 (PLA-05, étape 3) — traitement des événements Stripe reçus par `/api/billing/webhook` (signature
 * vérifiée par la route). Le fournisseur est retrouvé par `metadata.companyId` (abonnement, session ou client),
 * sans migration.
 *
 * Un événement ne fait que signaler un changement : l'état est relu chez Stripe (`stripe-subscription-state.ts`),
 * puis l'offre est recalculée. Événements rejoués ou dans le désordre donnent donc le même résultat.
 *
 * - payé : palier et options tirés des lignes de l'abonnement, entreprise en essai ou inactive passée « active » ;
 * - premier prélèvement SEPA en route : même chose, avec « Prélèvement en cours » (décision par défaut du
 *   29 décembre 2026). S'il échoue, tout est remis comme avant ; les prélèvements suivants d'une entreprise jamais
 *   payée n'ouvrent plus rien avant l'encaissement ;
 * - échec d'un renouvellement : date gardée (bandeau du gérant), aucune coupure pendant les relances (`past_due`) ;
 * - résilié ou impayé pour de bon : options coupées, lecture seule (`read-only.ts`).
 *
 * Un événement de l'autre mode (`livemode`) est ignoré sans rien écrire.
 */
import type { CompanyStatus, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { saveCompanyPlan, type CompanyPlanDb, type CompanyPlanUpdate } from "@/domains/company/company-plan.service";
import { allOptions, billingForMode, readCompanyPlan, type BillingMode, type CompanyPlan, type PlanBilling, type PlanOptions } from "@/domains/company/plan";
import { planFromSubscription, stripeId } from "@/domains/billing/stripe-plan";
import { readSubscriptionState, type StripeSubscriptionReader, type SubscriptionState } from "@/domains/billing/stripe-subscription-state";
import { reportOperationalIncident, type OperationalIncident } from "@/lib/operations/incident-reporter";

/** Événements à cocher sur le webhook, chez Stripe (`docs/OPERATIONS.md`). */
export const STRIPE_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.dispute.created",
] as const;

export interface StripeEventLike {
  id: string;
  type: string;
  /** Horodatage Stripe, en secondes. */
  created: number;
  /** Vrai : événement du compte réel. */
  livemode?: boolean;
  data: { object: unknown };
}

export type StripeWebhookDb = CompanyPlanDb & Pick<PrismaClient, "company">;

export interface StripeWebhookDeps {
  db?: StripeWebhookDb;
  /** Mode du serveur (`stripe-config.ts`). */
  mode: BillingMode;
  stripe: StripeSubscriptionReader;
  /** `metadata.companyId` d'un client Stripe, quand l'objet reçu ne le porte pas. */
  retrieveCustomerCompanyId?: (customerId: string) => Promise<string | null>;
  /** Alerte à l'équipe Annona (double abonnement, contestation). */
  report?: (incident: OperationalIncident) => Promise<unknown>;
  now?: Date;
}

export type StripeWebhookResult =
  | { outcome: "applied"; companyId: string }
  | { outcome: "duplicate" | "stale"; companyId: string }
  | { outcome: "ignored"; reason: string };

const KEPT_EVENT_IDS = 30;

type Obj = Record<string, unknown>;
const asObj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const companyIdOf = (value: unknown): string | null => text(asObj(asObj(value).metadata).companyId);
const idOf = (value: unknown) => stripeId(value as string | { id: string } | null | undefined);
const isoFromSeconds = (seconds: number) => new Date(seconds * 1000).toISOString();

/** Plus ancienne de deux dates ISO : l'ordre d'arrivée des échecs ne change pas la date gardée. */
const earliest = (previous: string | null | undefined, date: string) => (previous && previous < date ? previous : date);

/** Abonnement désigné par l'événement, et entreprise quand l'objet reçu la porte. */
function eventTarget(event: StripeEventLike): { subscriptionId: string | null; companyId: string | null } {
  const object = asObj(event.data.object);
  if (event.type.startsWith("checkout.session.")) {
    if (object.mode !== "subscription") return { subscriptionId: null, companyId: null };
    return { subscriptionId: idOf(object.subscription), companyId: companyIdOf(object) ?? text(object.client_reference_id) };
  }
  if (event.type.startsWith("customer.subscription.")) return { subscriptionId: text(object.id), companyId: companyIdOf(object) };
  // Facture sans abonnement (mise en service, par exemple) : ne concerne pas l'offre.
  const details = asObj(asObj(object.parent).subscription_details);
  return { subscriptionId: idOf(details.subscription) ?? idOf(object.subscription), companyId: companyIdOf(details) };
}

/** Abonnement relu chez Stripe ; `null` s'il n'existe pas dans ce compte. */
async function readState(stripe: StripeSubscriptionReader, id: string): Promise<SubscriptionState | null> {
  try {
    return await readSubscriptionState(stripe, id);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "resource_missing") return null;
    throw error;
  }
}

const endedDate = (state: SubscriptionState, event: StripeEventLike) => isoFromSeconds(state.subscription.ended_at ?? event.created);

/** Offre d'une entreprise dont l'abonnement payé est terminé. */
function endPlan(plan: CompanyPlan, state: SubscriptionState, event: StripeEventLike): CompanyPlan {
  return { ...plan, options: allOptions(false), billing: { ...plan.billing, endedAt: plan.billing.endedAt ?? endedDate(state, event) } };
}

/** Premier paiement refusé : l'offre et le statut d'avant sont remis ; jamais d'accès gratuit. */
function closeUnpaid(plan: CompanyPlan, status: CompanyStatus, sameSubscription: boolean, event: StripeEventLike): CompanyPlanUpdate {
  const { billing } = plan;
  const at = isoFromSeconds(event.created);
  const before = billing.beforeFirstPayment;
  const restorable = before && (before.status === "ACTIVE" || before.status === status || (status === "ACTIVE" && (before.status === "TRIAL" || before.status === "INACTIVE")));
  if (before && !restorable) {
    // Suspendue entre-temps par l'équipe : la suspension reste, et la lever rendrait l'entreprise « active », pas à
    // l'essai. Lecture seule, pour ne pas laisser d'accès gratuit.
    return { tier: before.tier, options: allOptions(false), billing: { source: "stripe", endedAt: before.endedAt ?? at, beforeFirstPayment: null, firstPaymentFailedAt: billing.firstPaymentFailedAt ?? at } };
  }
  if (before) {
    return {
      tier: before.tier,
      options: before.options as PlanOptions,
      billing: { source: before.source, endedAt: before.endedAt, beforeFirstPayment: null, firstPaymentFailedAt: billing.firstPaymentFailedAt ?? at },
      ...(status === "ACTIVE" && before.status !== "ACTIVE" ? { status: before.status } : {}),
    };
  }
  // Ouvert sans trace de l'état d'avant (offre enregistrée par l'ancien code) : lecture seule.
  if (sameSubscription && billing.source === "stripe" && status === "ACTIVE" && !billing.endedAt && !billing.firstPaymentFailedAt) {
    return { options: allOptions(false), billing: { source: "stripe", endedAt: at, firstPaymentFailedAt: at } };
  }
  return { billing: { source: billing.source, firstPaymentFailedAt: billing.firstPaymentFailedAt ?? at } };
}

/** Nouvelle offre d'après l'état relu chez Stripe. Calcul pur. */
function nextPlan(plan: CompanyPlan, status: CompanyStatus, state: SubscriptionState, event: StripeEventLike): CompanyPlanUpdate {
  const { billing } = plan;
  const { subscription, access, processing, failed } = state;
  const opens = access === "open" || (access === "pending" && !billing.firstPaymentFailedAt);
  const lines = planFromSubscription({ ...subscription, status: opens ? "active" : subscription.status });
  const neverPaidEnd = access === "ended" && !state.everPaid;
  const common: Partial<PlanBilling> = {
    stripeCustomerId: lines.customerId ?? billing.stripeCustomerId ?? null,
    stripeSubscriptionId: subscription.id,
    // Terminé sans avoir jamais été payé : comme un premier paiement expiré, pas comme une résiliation
    // (la suppression des données ne part que d'un abonnement `canceled`).
    subscriptionStatus: neverPaidEnd ? "incomplete_expired" : subscription.status,
    currentPeriodEnd: lines.currentPeriodEnd,
    paymentPendingAt: processing ? billing.paymentPendingAt ?? isoFromSeconds(event.created) : null,
    paymentFailedAt: failed && state.everPaid ? earliest(billing.paymentFailedAt, isoFromSeconds(event.created)) : null,
  };
  const activated: { status?: CompanyStatus } = status === "TRIAL" || status === "INACTIVE" ? { status: "ACTIVE" } : {};
  const offer = { ...(lines.tier ? { tier: lines.tier } : {}), ...(lines.options ? { options: lines.options } : {}) };

  if (access === "open") {
    return { ...offer, ...activated, billing: { ...common, source: "stripe", endedAt: null, firstPaymentFailedAt: null, beforeFirstPayment: null } };
  }
  if (opens) {
    const beforeFirstPayment = billing.beforeFirstPayment ?? {
      status,
      tier: plan.tier,
      options: { ...plan.options },
      source: billing.source,
      endedAt: billing.endedAt ?? null,
    };
    return { ...offer, ...activated, billing: { ...common, source: "stripe", endedAt: null, beforeFirstPayment } };
  }
  if (access === "ended" && state.everPaid) {
    // Offre accordée par l'équipe après la fin : un événement en retard ne la retire pas.
    if (billing.source === "manual") return { billing: { ...common, source: "manual" } };
    const ended = endPlan(plan, state, event);
    return { ...(lines.tier ? { tier: lines.tier } : {}), options: ended.options, billing: { ...common, source: "stripe", endedAt: ended.billing.endedAt, beforeFirstPayment: null } };
  }
  // Ouvert pendant le prélèvement, puis refusé alors que Stripe attend encore un paiement (`incomplete`).
  const refusedWhileWaiting = access === "waiting" && failed && Boolean(billing.beforeFirstPayment) && billing.stripeSubscriptionId === subscription.id;
  if (access === "refused" || neverPaidEnd || refusedWhileWaiting) {
    // Simple carte refusée ou page abandonnée : rien n'avait été ouvert, ce n'est pas un prélèvement rejeté.
    if (neverPaidEnd && !billing.beforeFirstPayment && subscription.status === "incomplete_expired") return { billing: { ...common, source: billing.source } };
    const closed = closeUnpaid(plan, status, billing.stripeSubscriptionId === subscription.id, event);
    return { ...closed, billing: { ...common, ...closed.billing } };
  }
  return { billing: { ...common, source: billing.source } };
}

async function applyState(state: SubscriptionState, companyId: string, event: StripeEventLike, readAt: string, deps: StripeWebhookDeps, db: StripeWebhookDb): Promise<StripeWebhookResult> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { settings: true } });
  if (!company) return { outcome: "ignored", reason: "COMPANY_NOT_FOUND" };
  const stored = readCompanyPlan(company.settings).billing;
  // Serveur en mode test (poste de développement) : un abonnement réel n'est jamais remplacé.
  if (stored.mode === "live" && deps.mode === "test") return { outcome: "ignored", reason: "LIVE_COMPANY" };
  const previous = billingForMode(stored, deps.mode);
  if (previous.processedEventIds?.includes(event.id)) return { outcome: "duplicate", companyId };

  // Un autre abonnement est enregistré : il garde la place s'il est payé ou en cours de prélèvement chez Stripe.
  const { id } = state.subscription;
  const otherId = previous.stripeSubscriptionId && previous.stripeSubscriptionId !== id ? previous.stripeSubscriptionId : null;
  const other = otherId ? await readState(deps.stripe, otherId) : null;
  const report = deps.report ?? reportOperationalIncident;
  if (!otherId && state.access === "ended" && state.everPaid && previous.subscriptionStatus === "incomplete_expired") {
    await report({
      source: "stripe.webhook",
      fingerprint: `stripe-paid-after-end:${id}`,
      summary: "Prélèvement encaissé après l'annulation de l'abonnement : à rembourser dans Stripe",
      severity: "error",
      context: { companyId, subscription: id },
    });
    return { outcome: "ignored", reason: "PAID_AFTER_END" };
  }
  if (otherId) {
    // Payé l'emporte sur « en cours de prélèvement » : un client qui a payé n'est jamais fermé par l'échec de l'autre.
    const paidFirst = state.access === "open" && other?.access === "pending";
    if (other && (other.access === "open" || other.access === "pending")) {
      if (state.access === "open" || state.access === "pending") {
        await report({
          source: "stripe.webhook",
          fingerprint: `stripe-double-subscription:${[id, otherId].sort().join(":")}`,
          summary: "Deux abonnements Stripe en cours pour la même entreprise : en résilier un, et le rembourser s'il est payé",
          severity: "error",
          context: { companyId, kept: paidFirst ? id : otherId, extra: paidFirst ? otherId : id },
        });
      }
      if (!paidFirst) return { outcome: "ignored", reason: "OTHER_SUBSCRIPTION" };
    }
    // Un abonnement terminé ou en attente ne remplace pas celui qui est enregistré.
    if (state.access === "ended" || state.access === "waiting") return { outcome: "ignored", reason: "OTHER_SUBSCRIPTION" };
  }

  let outcome: "applied" | "stale" | "live" = "applied";
  await saveCompanyPlan(
    companyId,
    (current, status) => {
      outcome = "applied";
      if (current.billing.mode === "live" && deps.mode === "test") {
        outcome = "live";
        return null;
      }
      const billing = billingForMode(current.billing, deps.mode);
      // L'abonnement enregistré a changé pendant la lecture : Stripe renverra l'événement, tout sera relu.
      if ((billing.stripeSubscriptionId ?? null) !== (previous.stripeSubscriptionId ?? null)) throw new Error("STRIPE_STATE_CHANGED");
      // Deux événements traités en même temps : la lecture la plus récente gagne.
      if (billing.stripeSubscriptionId === id && billing.stripeReadAt && billing.stripeReadAt > readAt) {
        outcome = "stale";
        return null;
      }
      let plan: CompanyPlan = { ...current, billing };
      // Fin de l'abonnement précédent pas encore reçue : comptée d'abord, pour ne jamais « remettre » un accès terminé.
      if (other?.access === "ended" && other.everPaid && billing.source === "stripe") plan = endPlan(plan, other, event);
      const update = nextPlan(plan, status, state, event);
      return {
        tier: plan.tier,
        options: plan.options,
        ...update,
        billing: {
          ...plan.billing,
          ...update.billing,
          mode: deps.mode,
          stripeReadAt: readAt,
          processedEventIds: [...(billing.processedEventIds ?? []), event.id].slice(-KEPT_EVENT_IDS),
        },
      };
    },
    { userId: null, source: "stripe" },
    db,
    deps.now ?? new Date()
  );
  if ((outcome as string) === "live") return { outcome: "ignored", reason: "LIVE_COMPANY" };
  return { outcome: outcome as "applied" | "stale", companyId };
}

export async function handleStripeEvent(event: StripeEventLike, deps: StripeWebhookDeps): Promise<StripeWebhookResult> {
  if ((event.livemode === true) !== (deps.mode === "live")) return { outcome: "ignored", reason: "WRONG_MODE" };
  if (!(STRIPE_WEBHOOK_EVENTS as readonly string[]).includes(event.type)) return { outcome: "ignored", reason: "UNHANDLED_TYPE" };
  const db = deps.db ?? (prisma as unknown as StripeWebhookDb);

  if (event.type === "charge.dispute.created") {
    // Paiement repris par la banque après coup (SEPA : 8 semaines sans motif) : décision humaine, pas de coupure seule.
    const dispute = asObj(event.data.object);
    await (deps.report ?? reportOperationalIncident)({
      source: "stripe.webhook",
      fingerprint: `stripe-dispute:${text(dispute.id) ?? event.id}`,
      summary: "Paiement d'abonnement contesté : à traiter dans Stripe (résilier l'abonnement si le client ne règle pas)",
      severity: "error",
      context: { dispute: text(dispute.id), reason: text(dispute.reason) },
    });
    return { outcome: "ignored", reason: "DISPUTE_REPORTED" };
  }

  const target = eventTarget(event);
  if (!target.subscriptionId) return { outcome: "ignored", reason: "NOT_SUBSCRIPTION" };
  const readAt = (deps.now ?? new Date()).toISOString();
  const state = await readState(deps.stripe, target.subscriptionId);
  if (!state) return { outcome: "ignored", reason: "SUBSCRIPTION_NOT_FOUND" };
  const customerId = stripeId(state.subscription.customer);
  const companyId =
    companyIdOf(state.subscription) ??
    target.companyId ??
    (customerId && deps.retrieveCustomerCompanyId ? await deps.retrieveCustomerCompanyId(customerId) : null);
  if (!companyId) return { outcome: "ignored", reason: "NO_COMPANY" };
  return applyState(state, companyId, event, readAt, deps, db);
}
