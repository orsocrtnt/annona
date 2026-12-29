/**
 * STRIPE-1 : choix fait sur la vitrine (palier et options), gardé dans le navigateur entre la vitrine,
 * l'inscription et l'écran Abonnement (aucune donnée envoyée avant le paiement).
 */
import { readPlanChoice, planChoiceToSearch, type PlanChoice } from "@/domains/company/plan";

const KEY = "annona.planChoice";

export function storePlanChoice(choice: PlanChoice): void {
  try {
    window.localStorage.setItem(KEY, planChoiceToSearch(choice));
  } catch {
    // Stockage indisponible (navigation privée) : le choix sera refait sur l'écran Abonnement.
  }
}

export function readStoredPlanChoice(): PlanChoice | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? readPlanChoice(new URLSearchParams(raw)) : null;
  } catch {
    return null;
  }
}

export function clearStoredPlanChoice(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // rien à effacer
  }
}
