import { z } from "zod";
import { PLAN_OPTION_INFO, PLAN_OPTION_KEYS, PLAN_TIERS, type PlanChoice } from "@/domains/company/plan";

/** STRIPE-1 : choix envoyé par l'écran Abonnement (palier et options achetables). */
export const planChoiceSchema = z
  .object({
    tier: z.enum(PLAN_TIERS),
    options: z.array(z.enum(PLAN_OPTION_KEYS)).max(PLAN_OPTION_KEYS.length),
  })
  .strict()
  .transform((value): PlanChoice => ({ tier: value.tier, options: [...new Set(value.options)].filter((key) => PLAN_OPTION_INFO[key].available) }));

/** Adresse de retour depuis Stripe : l'adresse publique configurée, sinon celle de la requête. */
export function appUrlFor(request: Request): string {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin).replace(/\/+$/, "");
}
