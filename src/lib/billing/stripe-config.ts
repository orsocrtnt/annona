/**
 * STRIPE-1 — configuration Stripe lue dans l'environnement (`.env.local`, Vercel) ; les clés ne sont jamais
 * versionnées ni affichées. **Mode test seulement** tant que les CGV (CGU-1) ne sont pas en ligne : une clé
 * secrète qui n'est pas une clé de test est refusée, et le paiement en ligne reste fermé.
 */

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string | null;
}

export function isStripeTestKey(key: string | undefined | null): key is string {
  return typeof key === "string" && /^(sk|rk)_test_[A-Za-z0-9]+/.test(key.trim());
}

export function readStripeConfig(env: Record<string, string | undefined> = process.env): StripeConfig | null {
  const secretKey = env.STRIPE_SECRET_KEY?.trim();
  if (!isStripeTestKey(secretKey)) return null;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() || null;
  return { secretKey, webhookSecret };
}

/** Paiement en ligne ouvert : clé secrète de test présente. */
export function stripeConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return readStripeConfig(env) !== null;
}
