"use client";

import type { PlanOptionKey } from "@/domains/company/plan";
import type { SessionCompany } from "@/domains/auth/session-user";
import { useAuthStore } from "@/stores/auth.store";

/**
 * Option lue dans la session. Le serveur a déjà validé l'offre (`toSessionUser`) et un livreur ne reçoit que
 * l'option de son écran : `readCompanyPlan`, qui attend l'offre entière, la croirait absente et ouvrirait tout.
 */
export function sessionHasOption(company: SessionCompany | null | undefined, key: PlanOptionKey): boolean {
  return company?.settings?.plan?.options?.[key] !== false;
}

/** STRIPE-1 : option incluse dans l'offre de l'entreprise connectée (tout est inclus sans offre enregistrée). */
export function useHasOption(key: PlanOptionKey): boolean {
  return useAuthStore((state) => sessionHasOption(state.user?.company, key));
}
