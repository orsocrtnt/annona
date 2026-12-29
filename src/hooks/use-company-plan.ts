"use client";

import { useMemo } from "react";
import { hasOption, readCompanyPlan, type CompanyPlan, type PlanOptionKey } from "@/domains/company/plan";
import { useAuthStore } from "@/stores/auth.store";

/** STRIPE-1 : offre de l'entreprise connectée, lue dans la session (`user.company.settings.plan`). */
export function useCompanyPlan(): CompanyPlan {
  const settings = useAuthStore((state) => state.user?.company?.settings);
  return useMemo(() => readCompanyPlan(settings), [settings]);
}

/** Option incluse dans l'offre de l'entreprise connectée (tout est inclus sans offre enregistrée). */
export function useHasOption(key: PlanOptionKey): boolean {
  const settings = useAuthStore((state) => state.user?.company?.settings);
  return useMemo(() => hasOption({ settings }, key), [settings, key]);
}
