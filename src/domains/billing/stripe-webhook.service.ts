/**
 * STRIPE-1 (PLA-05, étape 3) — traitement des événements Stripe reçus par `/api/billing/webhook` (signature
 * vérifiée par la route). Le fournisseur est retrouvé par `metadata.companyId` (client et abonnement), sans
 * migration. Traitement idempotent : un événement déjà appliqué (identifiant gardé dans l'offre) ou plus
 * ancien que le dernier appliqué ne change rien.
 *
 * - `checkout.session.completed`, `customer.subscription.created|updated|deleted` : palier et options recalculés
 *   à partir des lignes de l'abonnement ; entreprise en essai ou inactive passée « active » quand il est payé.
 * - `invoice.payment_failed` : date du premier échec gardée (bandeau du gérant), aucune coupure immédiate ;
 *   Stripe relance le paiement, l'abonnement reste ouvert (`past_due`) puis se termine s'il reste impayé.
 * - `invoice.paid` : échec effacé.
 */
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { saveCompanyPlan, type CompanyPlanDb } from "@/domains/company/company-plan.service";
import { readCompanyPlan, type PlanBilling } from "@/domains/company/plan";
import { planFromSubscription, stripeId, type StripeSubscriptionLike, type SubscriptionPlan } from "@/domains/billing/stripe-plan";

export interface StripeEventLike {
  id: string;
  type: string;
  /** Horodatage Stripe, en secondes. */
  created: number;
  data: { object: unknown };
}

export type StripeWebhookDb = CompanyPlanDb & Pick<PrismaClient, "company">;

export interface StripeWebhookDeps {
  db?: StripeWebhookDb;
  /** Abonnement relu chez Stripe (état le plus récent). */
  retrieveSubscription: (id: string) => Promise<StripeSubscriptionLike>;
  /** `metadata.companyId` d'un client Stripe, quand l'objet reçu ne le porte pas. */
  retrieveCustomerCompanyId?: (customerId: string) => Promise<string | null>;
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

async function companyExists(db: StripeWebhookDb, companyId: string): Promise<boolean> {
  return (await db.company.findUnique({ where: { id: companyId }, select: { id: true } })) !== null;
}

/** Déjà appliqué ou plus ancien que le dernier événement appliqué ? */
async function replayState(db: StripeWebhookDb, companyId: string, event: StripeEventLike): Promise<"duplicate" | "stale" | null> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { settings: true } });
  const billing = readCompanyPlan(company?.settings).billing;
  if (billing.processedEventIds?.includes(event.id)) return "duplicate";
  if (typeof billing.lastEventCreated === "number" && event.created < billing.lastEventCreated) return "stale";
  return null;
}

function eventTrail(previous: PlanBilling, event: StripeEventLike): Partial<PlanBilling> {
  return {
    lastEventCreated: Math.max(previous.lastEventCreated ?? 0, event.created),
    processedEventIds: [...(previous.processedEventIds ?? []), event.id].slice(-KEPT_EVENT_IDS),
  };
}

async function currentBilling(db: StripeWebhookDb, companyId: string): Promise<PlanBilling> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { settings: true } });
  return readCompanyPlan(company?.settings).billing;
}

/**
 * Fin de l'abonnement, départ de la lecture seule (`read-only.ts`) : posée une fois, effacée par un paiement
 * réussi. Un nouvel abonnement en attente ou jamais payé (`incomplete…`) n'y change rien.
 */
function subscriptionEndedAt(previous: PlanBilling, plan: SubscriptionPlan, subscription: StripeSubscriptionLike, event: StripeEventLike): string | null {
  if (plan.status === "active" || plan.status === "trialing") return null;
  if (previous.endedAt) return previous.endedAt;
  if (!plan.ended || plan.status === "incomplete_expired") return null;
  return new Date((subscription.ended_at ?? event.created) * 1000).toISOString();
}

async function applySubscription(
  db: StripeWebhookDb,
  companyId: string,
  subscription: StripeSubscriptionLike,
  event: StripeEventLike,
  options: { deleted?: boolean; fresh?: boolean; now: Date }
): Promise<StripeWebhookResult> {
  if (!(await companyExists(db, companyId))) return { outcome: "ignored", reason: "COMPANY_NOT_FOUND" };
  const replay = await replayState(db, companyId, event);
  // Abonnement relu chez Stripe (`fresh`) : son état est le plus récent, un événement ancien peut l'appliquer.
  if (replay === "duplicate" || (replay === "stale" && !options.fresh)) return { outcome: replay, companyId };
  const previous = await currentBilling(db, companyId);
  // Un ancien abonnement terminé ne remplace pas l'abonnement en cours.
  if (previous.stripeSubscriptionId && previous.stripeSubscriptionId !== subscription.id && (options.deleted || subscription.status === "canceled")) {
    return { outcome: "ignored", reason: "OTHER_SUBSCRIPTION" };
  }
  const plan = planFromSubscription(subscription, { deleted: options.deleted });
  await saveCompanyPlan(
    companyId,
    {
      ...(plan.tier ? { tier: plan.tier } : {}),
      ...(plan.options ? { options: plan.options } : {}),
      billing: {
        source: "stripe",
        stripeCustomerId: plan.customerId ?? previous.stripeCustomerId ?? null,
        stripeSubscriptionId: plan.subscriptionId,
        subscriptionStatus: plan.status,
        currentPeriodEnd: plan.currentPeriodEnd,
        endedAt: subscriptionEndedAt(previous, plan, subscription, event),
        ...(plan.status === "active" || plan.status === "trialing" ? { paymentFailedAt: null } : {}),
        ...eventTrail(previous, event),
      },
    },
    { userId: null, source: "stripe" },
    db,
    options.now
  );
  if (plan.status === "active" || plan.status === "trialing") {
    // Essai ou entreprise inactive : active après paiement. Une suspension posée par l'équipe reste en place.
    await db.company.updateMany({ where: { id: companyId, status: { in: ["TRIAL", "INACTIVE"] } }, data: { status: "ACTIVE" } });
  }
  return { outcome: "applied", companyId };
}

async function invoiceCompanyId(invoice: Obj, deps: StripeWebhookDeps): Promise<string | null> {
  const details = asObj(asObj(invoice.parent).subscription_details);
  const direct = companyIdOf(details) ?? companyIdOf(invoice.subscription_details) ?? companyIdOf(invoice);
  if (direct) return direct;
  const customerId = stripeId(invoice.customer as string | { id: string } | null);
  return customerId && deps.retrieveCustomerCompanyId ? deps.retrieveCustomerCompanyId(customerId) : null;
}

async function applyInvoice(event: StripeEventLike, deps: StripeWebhookDeps, failed: boolean, now: Date): Promise<StripeWebhookResult> {
  const db = deps.db ?? (prisma as unknown as StripeWebhookDb);
  const invoice = asObj(event.data.object);
  const companyId = await invoiceCompanyId(invoice, deps);
  if (!companyId) return { outcome: "ignored", reason: "NO_COMPANY" };
  if (!(await companyExists(db, companyId))) return { outcome: "ignored", reason: "COMPANY_NOT_FOUND" };
  const replay = await replayState(db, companyId, event);
  if (replay === "duplicate") return { outcome: "duplicate", companyId };
  const previous = await currentBilling(db, companyId);
  const paymentFailedAt = failed ? previous.paymentFailedAt ?? new Date(event.created * 1000).toISOString() : null;
  await saveCompanyPlan(
    companyId,
    {
      billing: {
        source: previous.source === "default" ? "stripe" : previous.source,
        paymentFailedAt,
        // Événement d'une facture : n'avance pas l'horloge des abonnements (ordre propre à chaque objet).
        processedEventIds: [...(previous.processedEventIds ?? []), event.id].slice(-KEPT_EVENT_IDS),
        ...(failed ? { subscriptionStatus: "past_due" } : {}),
      },
    },
    { userId: null, source: "stripe" },
    db,
    now
  );
  return { outcome: "applied", companyId };
}

export async function handleStripeEvent(event: StripeEventLike, deps: StripeWebhookDeps): Promise<StripeWebhookResult> {
  const db = deps.db ?? (prisma as unknown as StripeWebhookDb);
  const now = deps.now ?? new Date();
  switch (event.type) {
    case "checkout.session.completed": {
      const session = asObj(event.data.object);
      if (session.mode !== "subscription") return { outcome: "ignored", reason: "NOT_SUBSCRIPTION" };
      const companyId = companyIdOf(session) ?? text(session.client_reference_id);
      const subscriptionId = stripeId(session.subscription as string | { id: string } | null);
      if (!companyId || !subscriptionId) return { outcome: "ignored", reason: "NO_COMPANY" };
      const subscription = await deps.retrieveSubscription(subscriptionId);
      return applySubscription(db, companyId, subscription, event, { fresh: true, now });
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object as StripeSubscriptionLike;
      const companyId = companyIdOf(subscription) ?? (deps.retrieveCustomerCompanyId && stripeId(subscription.customer)
        ? await deps.retrieveCustomerCompanyId(stripeId(subscription.customer)!)
        : null);
      if (!companyId) return { outcome: "ignored", reason: "NO_COMPANY" };
      return applySubscription(db, companyId, subscription, event, { deleted: event.type === "customer.subscription.deleted", now });
    }
    case "invoice.payment_failed":
      return applyInvoice(event, deps, true, now);
    case "invoice.paid":
      return applyInvoice(event, deps, false, now);
    default:
      return { outcome: "ignored", reason: "UNHANDLED_TYPE" };
  }
}
