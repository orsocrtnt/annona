import "server-only";
import Stripe from "stripe";
import type { StripeBilling, StripeBillingClient } from "@/domains/billing/stripe-billing.service";
import { readStripeConfig } from "@/lib/billing/stripe-config";

/** STRIPE-1 : client Stripe du serveur, en test ou en réel (voir `stripe-config.ts`) ; `null` si non configuré. */
let cached: { key: string; client: Stripe } | null = null;

export function getStripe(): Stripe | null {
  const config = readStripeConfig();
  if (!config) return null;
  if (cached?.key !== config.secretKey) {
    // Stripe en panne : réponse rapide à l'écran plutôt qu'une fonction coupée par l'hébergeur.
    cached = { key: config.secretKey, client: new Stripe(config.secretKey, { appInfo: { name: "Annona" }, timeout: 10_000, maxNetworkRetries: 1 }) };
  }
  return cached.client;
}

/** Client, mode et interrupteur, pour les services de l'abonnement. */
export function getStripeBilling(): StripeBilling | null {
  const config = readStripeConfig();
  const client = getStripe();
  if (!config || !client) return null;
  return { client: client as unknown as StripeBillingClient, mode: config.mode, checkoutOpen: config.checkoutOpen };
}
