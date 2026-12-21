import { NextResponse } from "next/server";
import { changeSubscription, type StripeBillingClient } from "@/domains/billing/stripe-billing.service";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { requireCompanyAdmin } from "@/lib/api/tenant-auth";
import { planChoiceSchema } from "@/lib/billing/billing-request";
import { getStripe } from "@/lib/billing/stripe-client";

/** STRIPE-1 (PLA-05) : change le palier ou les options d'un abonnement en cours (prorata Stripe ; offre mise à jour par le webhook). */
export async function PATCH(request: Request) {
  return withApiHandler(async () => {
    const guard = await requireCompanyAdmin("settings:update");
    if ("error" in guard) return guard.error;
    const choice = planChoiceSchema.parse(await readJsonBody(request));
    const data = await changeSubscription(
      getStripe() as unknown as StripeBillingClient | null,
      { companyId: guard.actor.companyId, userId: guard.actor.user.id, email: guard.actor.user.email ?? null },
      choice
    );
    return NextResponse.json({ data, success: true });
  });
}
