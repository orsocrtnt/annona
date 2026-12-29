/**
 * STRIPE-1 — configuration Stripe lue dans l'environnement (`.env.local`, Vercel) ; les clés ne sont jamais
 * versionnées ni affichées. Deux modes, dans deux comptes Stripe séparés (décision d'Orso du 29 décembre 2026) :
 * - test : clé `sk_test_` ou `rk_test_`, acceptée partout ;
 * - réel : clé `sk_live_` ou `rk_live_`, acceptée seulement sur le site en production (`VERCEL_ENV=production`).
 *
 * `STRIPE_CHECKOUT` ouvre ou ferme les NOUVEAUX abonnements seulement ; webhook, portail, changement d'offre et
 * résiliation marchent toujours, pour ne jamais gêner un client qui paie déjà.
 */
import type { BillingMode } from "@/domains/company/plan";

type Env = Record<string, string | undefined>;

export interface StripeConfig {
  mode: BillingMode;
  secretKey: string;
  webhookSecret: string | null;
  /** Nouveaux abonnements ouverts (`STRIPE_CHECKOUT`). */
  checkoutOpen: boolean;
}

/** Mode d'une clé secrète, ou `null` si ce n'en est pas une. */
export function stripeKeyMode(key: string | undefined | null): BillingMode | null {
  const match = /^(?:sk|rk)_(test|live)_[A-Za-z0-9]+$/.exec(key?.trim() ?? "");
  return match ? (match[1] as BillingMode) : null;
}

/**
 * Interrupteur : sur le site en production, fermé sauf `on`, quelle que soit la clé (avec une clé de test, la carte
 * de test de Stripe y ouvrirait un abonnement gratuit) ; ailleurs, clé de test seulement, ouvert sauf `off`.
 */
function checkoutSwitch(mode: BillingMode, webhookSecret: string | null, env: Env): boolean {
  const value = env.STRIPE_CHECKOUT?.trim().toLowerCase();
  if (mode === "test") return env.VERCEL_ENV === "production" ? value === "on" : value !== "off";
  // Sans secret du webhook, un vrai client serait débité sans que son offre s'ouvre.
  return value === "on" && webhookSecret !== null;
}

export function readStripeConfig(env: Env = process.env): StripeConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim() ?? "";
  const mode = stripeKeyMode(secretKey);
  if (!mode || (mode === "live" && env.VERCEL_ENV !== "production")) return null;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() || null;
  return { mode, secretKey, webhookSecret, checkoutOpen: checkoutSwitch(mode, webhookSecret, env) };
}
