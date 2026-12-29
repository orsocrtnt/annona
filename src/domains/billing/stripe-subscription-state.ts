/**
 * STRIPE-1 (PLA-05) — où en est vraiment un abonnement, relu chez Stripe : payé, prélèvement en route, refusé.
 *
 * Le statut de l'abonnement ne suffit pas avec le prélèvement SEPA : Stripe le passe `active` alors que le premier
 * prélèvement est encore en traitement (plusieurs jours ouvrés), puis `past_due` s'il échoue. On regarde donc
 * aussi la dernière facture, son paiement, et si une facture de cet abonnement a déjà été payée.
 * https://docs.stripe.com/billing/subscriptions/sepa-debit
 *
 * Le résultat ne dépend que de l'état chez Stripe, jamais de l'ordre ni du nombre des événements reçus.
 */
import { ENDED_STATUSES, stripeId, type StripeSubscriptionLike } from "@/domains/billing/stripe-plan";

/** Lectures Stripe nécessaires (interface réduite du SDK). */
export interface StripeSubscriptionReader {
  subscriptions: { retrieve(id: string, params?: { expand: string[] }): Promise<StripeSubscriptionLike> };
  invoices: { list(params: { subscription: string; status: "paid"; limit: number }): Promise<{ data: Array<{ id?: string }> }> };
  invoicePayments: {
    list(params: { invoice: string; limit: number; expand: string[] }): Promise<{
      data: Array<{ created: number; payment: { payment_intent?: string | { id: string; status: string } } }>;
    }>;
  };
}

export type SubscriptionAccess =
  /** Payé (ou relance en cours d'un client qui a déjà payé) : l'offre est ouverte. */
  | "open"
  /** Premier prélèvement accepté, en route. */
  | "pending"
  /** Premier prélèvement refusé : jamais payé. */
  | "refused"
  /** Premier paiement pas encore fait (`incomplete`) : rien ne change. */
  | "waiting"
  /** Terminé : résilié ou impayé pour de bon. */
  | "ended";

export interface SubscriptionState {
  subscription: StripeSubscriptionLike;
  access: SubscriptionAccess;
  /** Une facture de cet abonnement a déjà été payée. */
  everPaid: boolean;
  /** Un prélèvement est en route (premier ou suivant). */
  processing: boolean;
  /** Le dernier paiement a échoué et n'est pas régularisé. */
  failed: boolean;
}

/** Statut du paiement le plus récent d'une facture. */
async function latestPaymentStatus(stripe: StripeSubscriptionReader, invoiceId: string): Promise<string | null> {
  const { data } = await stripe.invoicePayments.list({ invoice: invoiceId, limit: 100, expand: ["data.payment.payment_intent"] });
  const latest = [...data].sort((a, b) => b.created - a.created)[0]?.payment.payment_intent;
  return latest && typeof latest === "object" ? latest.status : null;
}

const PAID_STATUSES = new Set(["active", "trialing"]);

export async function readSubscriptionState(stripe: StripeSubscriptionReader, subscriptionId: string): Promise<SubscriptionState> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  const invoice = subscription.latest_invoice;
  const invoiceStatus = invoice && typeof invoice === "object" ? invoice.status : null;
  const { status } = subscription;
  // Cas courant : abonnement actif et rien en attente.
  if (PAID_STATUSES.has(status) && invoiceStatus !== "open" && invoiceStatus !== "uncollectible") {
    return { subscription, access: "open", everPaid: true, processing: false, failed: false };
  }
  const everPaid = (await stripe.invoices.list({ subscription: subscriptionId, status: "paid", limit: 1 })).data.length > 0;
  if (ENDED_STATUSES.has(status)) return { subscription, access: "ended", everPaid, processing: false, failed: status === "unpaid" };

  const payment = invoiceStatus === "open" ? await latestPaymentStatus(stripe, stripeId(invoice)!) : null;
  // Encaissé à l'instant, facture pas encore mise à jour : traité comme en route, l'événement suivant conclut.
  const processing = payment === "processing" || payment === "succeeded";
  const failed = status === "past_due" || payment === "requires_payment_method" || payment === "canceled";
  let access: SubscriptionAccess;
  if (everPaid) access = "open";
  else if (processing) access = "pending";
  else if (status === "incomplete") access = "waiting";
  else access = failed || invoiceStatus === "uncollectible" ? "refused" : "waiting";
  return { subscription, access, everPaid, processing, failed };
}
