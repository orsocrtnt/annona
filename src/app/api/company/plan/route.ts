import { NextResponse } from "next/server";
import { getCompanyPlan } from "@/domains/company/company-plan.service";
import { companyPlanView } from "@/domains/company/plan";
import { readOnlyState } from "@/domains/company/read-only";
import { trialState } from "@/domains/company/trial";
import { withApiHandler } from "@/lib/api/route-handler";
import { requireCompanyAdmin } from "@/lib/api/tenant-auth";
import { readStripeConfig } from "@/lib/billing/stripe-config";

/** STRIPE-1 (PLA-04, PLA-05) : offre de l'entreprise (palier, options, état de l'abonnement), pour son gérant. */
export async function GET() {
  return withApiHandler(async () => {
    const guard = await requireCompanyAdmin("settings:read");
    if ("error" in guard) return guard.error;
    const plan = await getCompanyPlan(guard.actor.companyId);
    const stripe = readStripeConfig();
    // Abonnement réel vu par un serveur en mode test (développement) : montré, sans action possible.
    const usable = stripe !== null && !(plan.billing.mode === "live" && stripe.mode === "test");
    return NextResponse.json(
      {
        data: {
          ...companyPlanView(plan, stripe?.mode),
          // Portail et changement d'offre ; `checkoutOpen` : nouveaux abonnements (interrupteur `STRIPE_CHECKOUT`).
          onlinePayment: usable,
          checkoutOpen: usable && stripe.checkoutOpen,
          trial: trialState(guard.actor.user.company),
          readOnly: readOnlyState(guard.actor.user.company),
        },
        success: true,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  });
}
