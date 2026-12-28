import { NextResponse } from "next/server";
import { createCheckoutSession, type StripeBillingClient } from "@/domains/billing/stripe-billing.service";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { requireCompanyAdmin } from "@/lib/api/tenant-auth";
import { appUrlFor, checkoutRequestSchema } from "@/lib/billing/billing-request";
import { getStripe } from "@/lib/billing/stripe-client";
import { zodIssueMessage } from "@/lib/config-messages";

/** STRIPE-1 (PLA-05) : ouvre le paiement Stripe Checkout de l'abonnement (socle + options choisies), mode test. */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const guard = await requireCompanyAdmin("settings:update");
    if ("error" in guard) return guard.error;
    const parsed = checkoutRequestSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return NextResponse.json({ error: zodIssueMessage(parsed.error, "Données invalides."), success: false }, { status: 400 });
    }
    const data = await createCheckoutSession(
      getStripe() as unknown as StripeBillingClient | null,
      { companyId: guard.actor.companyId, userId: guard.actor.user.id, email: guard.actor.user.email ?? null },
      parsed.data,
      appUrlFor(request)
    );
    return NextResponse.json({ data, success: true });
  });
}
