import { NextResponse } from "next/server";
import { handleStripeEvent, type StripeEventLike } from "@/domains/billing/stripe-webhook.service";
import type { StripeSubscriptionLike } from "@/domains/billing/stripe-plan";
import { readStripeConfig } from "@/lib/billing/stripe-config";
import { getStripe } from "@/lib/billing/stripe-client";

export const runtime = "nodejs";

/**
 * STRIPE-1 (PLA-05) : événements Stripe. Chemin exempté du contrôle d'origine (`origin-check.ts`) : la
 * signature `Stripe-Signature` est vérifiée sur le corps brut. Erreur de traitement → 500 (Stripe réessaie).
 */
export async function POST(request: Request) {
  const config = readStripeConfig();
  const stripe = getStripe();
  if (!config?.webhookSecret || !stripe) return NextResponse.json({ error: "Webhook non configuré." }, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Signature absente." }, { status: 400 });
  const payload = await request.text();
  let event: StripeEventLike;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, config.webhookSecret) as unknown as StripeEventLike;
  } catch {
    return NextResponse.json({ error: "Signature invalide." }, { status: 400 });
  }
  try {
    const result = await handleStripeEvent(event, {
      retrieveSubscription: async (id) => (await stripe.subscriptions.retrieve(id)) as unknown as StripeSubscriptionLike,
      retrieveCustomerCompanyId: async (id) => {
        const customer = await stripe.customers.retrieve(id);
        return "deleted" in customer && customer.deleted ? null : (customer.metadata?.companyId ?? null);
      },
    });
    return NextResponse.json({ received: true, outcome: result.outcome });
  } catch (error) {
    console.error("[Stripe webhook]", event.type, event.id, error);
    return NextResponse.json({ error: "Traitement impossible." }, { status: 500 });
  }
}
