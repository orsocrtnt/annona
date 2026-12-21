import { NextResponse } from "next/server";
import { createPortalSession, type StripeBillingClient } from "@/domains/billing/stripe-billing.service";
import { withApiHandler } from "@/lib/api/route-handler";
import { requireCompanyAdmin } from "@/lib/api/tenant-auth";
import { appUrlFor } from "@/lib/billing/billing-request";
import { getStripe } from "@/lib/billing/stripe-client";

/** STRIPE-1 (PLA-05) : portail client Stripe (moyen de paiement, factures, résiliation). */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const guard = await requireCompanyAdmin("settings:update");
    if ("error" in guard) return guard.error;
    const session = await createPortalSession(
      getStripe() as unknown as StripeBillingClient | null,
      { companyId: guard.actor.companyId, userId: guard.actor.user.id, email: guard.actor.user.email ?? null },
      appUrlFor(request)
    );
    return NextResponse.json({ data: { url: session.url }, success: true });
  });
}
