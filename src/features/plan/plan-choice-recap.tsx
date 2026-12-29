"use client";

import { useEffect } from "react";
import { PLAN_OPTION_INFO, PLAN_TIER_INFO, planMonthlyTotal, type PlanChoice } from "@/domains/company/plan";
import { subscriptionVatWording } from "@/domains/billing/subscription-vat";
import { TRIAL_DAYS } from "@/domains/company/trial";
import { storePlanChoice } from "@/features/plan/plan-choice-storage";

/**
 * STRIPE-1 : rappel, à l'inscription, de l'offre choisie sur la vitrine. Le choix est gardé dans le navigateur
 * (y compris après « Continuer avec Google ») et repris sur l'écran Abonnement pour le paiement.
 */
export function PlanChoiceRecap({ choice }: { choice: PlanChoice | null }) {
  useEffect(() => {
    if (choice) storePlanChoice(choice);
  }, [choice]);
  if (!choice) return null;
  const options = choice.options.map((key) => PLAN_OPTION_INFO[key].label);
  return (
    <div className="mt-6 rounded-[14px] border bg-card px-4 py-3 text-sm" data-testid="plan-choice-recap">
      <p className="font-medium">
        Offre choisie : palier {PLAN_TIER_INFO[choice.tier].label}, {planMonthlyTotal(choice.tier, choice.options)} € {subscriptionVatWording().perMonth}
      </p>
      <p className="mt-1 text-text-secondary">
        Socle{options.length ? ` + ${options.join(", ")}` : " seul"}. Vous commencez par {TRIAL_DAYS} jours d&apos;essai, toutes options
        ouvertes et sans carte bancaire ; le paiement se fait ensuite dans Paramètres › Abonnement.
      </p>
    </div>
  );
}
