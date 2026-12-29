/**
 * STRIPE-1 : Stripe en mémoire (aucun appel réseau, aucune clé). Garde l'état des abonnements, factures, paiements
 * et pages de paiement ; les services testés lisent cet état comme ils liraient l'API.
 */
import type { StripeSubscriptionLike } from "../../src/domains/billing/stripe-plan";
import type { StripeBillingClient } from "../../src/domains/billing/stripe-billing.service";

type PaymentStatus = "processing" | "succeeded" | "requires_payment_method" | "requires_action";

export function createFakeStripe() {
  const subscriptions = new Map<string, StripeSubscriptionLike>();
  /** Abonnements dont une facture a été payée. */
  const paid = new Set<string>();
  /** Paiements par facture, du plus ancien au plus récent. */
  const payments = new Map<string, PaymentStatus[]>();
  const sessions: Array<{ id: string; status: "open" | "expired" | "complete"; params: Record<string, unknown> }> = [];
  const calls: string[] = [];
  let customers = 0;
  let down: Error | null = null;

  const call = <T>(name: string, run: () => T) => async () => {
    calls.push(name);
    if (down) throw down;
    return run();
  };
  const missing = () => Object.assign(new Error("No such object"), { type: "StripeInvalidRequestError", code: "resource_missing" });

  const client = {
    customers: { create: () => call("customers.create", () => ({ id: `cus_new${(customers += 1)}` }))() },
    prices: { list: ({ lookup_keys }: { lookup_keys: string[] }) => call("prices.list", () => ({ data: lookup_keys.map((key) => ({ id: `price_${key}`, lookup_key: key })) }))() },
    taxRates: { list: () => call("taxRates.list", () => ({ data: [] }))() },
    invoices: {
      list: ({ subscription }: { subscription: string }) => call("invoices.list", () => ({ data: paid.has(subscription) ? [{ id: "in_paid" }] : [] }))(),
      voidInvoice: (id: string) =>
        call(`void:${id}`, () => {
          for (const sub of subscriptions.values()) if (typeof sub.latest_invoice === "object" && sub.latest_invoice?.id === id) sub.latest_invoice = { id, status: "void" };
        })(),
    },
    invoicePayments: {
      list: ({ invoice }: { invoice: string }) =>
        call("invoicePayments.list", () => ({
          data: (payments.get(invoice) ?? []).map((status, index) => ({ created: index, payment: { payment_intent: { id: `pi_${index}`, status } } })),
        }))(),
    },
    subscriptions: {
      retrieve: (id: string) =>
        call(`retrieve:${id}`, () => {
          const found = subscriptions.get(id);
          if (!found) throw missing();
          return structuredClone(found);
        })(),
      list: ({ customer }: { customer: string }) => call(`subscriptions.list:${customer}`, () => ({ data: [...subscriptions.values()].filter((sub) => sub.customer === customer) }))(),
      cancel: (id: string) =>
        call(`cancel:${id}`, () => {
          const found = subscriptions.get(id)!;
          found.status = "canceled";
          return structuredClone(found);
        })(),
      update: (id: string) => call(`update:${id}`, () => subscriptions.get(id)!)(),
    },
    checkout: {
      sessions: {
        create: (params: Record<string, unknown>) =>
          call("sessions.create", () => {
            const id = `cs_${sessions.length + 1}`;
            sessions.push({ id, status: "open", params });
            return { id, url: `https://checkout.stripe.test/${id}` };
          })(),
        list: ({ customer }: { customer: string }) => call("sessions.list", () => ({ data: sessions.filter((s) => s.status === "open" && s.params.customer === customer) }))(),
        expire: (id: string) => call(`expire:${id}`, () => { sessions.find((s) => s.id === id)!.status = "expired"; })(),
      },
    },
    billingPortal: {
      configurations: { list: () => call("portal.configurations", () => ({ data: [] }))() },
      sessions: { create: ({ customer }: { customer: string }) => call(`portal:${customer}`, () => ({ url: `https://portal.stripe.test/${customer}` }))() },
    },
  } as unknown as StripeBillingClient;

  return {
    client,
    subscriptions,
    paid,
    payments,
    sessions,
    calls,
    /** Panne simulée (`null` : rétabli). */
    fail(error: Error | null) {
      down = error;
    },
  };
}

export type FakeStripe = ReturnType<typeof createFakeStripe>;
