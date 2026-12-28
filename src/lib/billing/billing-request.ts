import { z } from "zod";
import { acceptedTermsField } from "@/domains/legal/terms";
import { PLAN_OPTION_INFO, PLAN_OPTION_KEYS, PLAN_TIERS, type PlanChoice } from "@/domains/company/plan";

/** STRIPE-1 : choix envoyé par l'écran Abonnement (palier et options achetables). */
const choiceFields = z.object({
  tier: z.enum(PLAN_TIERS),
  options: z.array(z.enum(PLAN_OPTION_KEYS)).max(PLAN_OPTION_KEYS.length),
});
const toPlanChoice = (value: z.infer<typeof choiceFields>): PlanChoice => ({
  tier: value.tier,
  options: [...new Set(value.options)].filter((key) => PLAN_OPTION_INFO[key].available),
});
export const planChoiceSchema = choiceFields.strict().transform(toPlanChoice);

/** Premier paiement : le même choix, et l'acceptation des CGV dès qu'elles sont publiées (CGU-1). */
export const checkoutRequestSchema = choiceFields.extend({ acceptTerms: acceptedTermsField("cgv") }).strict().transform(toPlanChoice);

/** Adresse de retour depuis Stripe : l'adresse publique configurée, sinon celle de la requête. */
export function appUrlFor(request: Request): string {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin).replace(/\/+$/, "");
}
