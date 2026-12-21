import "server-only";
import Stripe from "stripe";
import { readStripeConfig } from "@/lib/billing/stripe-config";

/** STRIPE-1 : client Stripe du serveur (clé de test seulement, voir `stripe-config.ts`) ; `null` si non configuré. */
let cached: { key: string; client: Stripe } | null = null;

export function getStripe(): Stripe | null {
  const config = readStripeConfig();
  if (!config) return null;
  if (cached?.key !== config.secretKey) cached = { key: config.secretKey, client: new Stripe(config.secretKey, { appInfo: { name: "Annona" } }) };
  return cached.client;
}
