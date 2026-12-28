/**
 * STRIPE-1 (PLA-05) — entreprise en lecture seule : essai terminé sans offre (décision d'Orso du 23 décembre
 * 2026) ou abonnement terminé, résilié ou impayé pour de bon (décision du 28 décembre 2026).
 *
 * Résiliation : l'abonnement court jusqu'à la fin de la période payée ; Stripe annonce alors sa fin et le
 * webhook pose `billing.endedAt`. Seul un paiement réussi l'efface : un nouvel abonnement en attente ou refusé
 * ne rouvre rien. Une offre réglée par l'équipe Annona (`billing.source = manual`) lève la lecture seule.
 *
 * Module sans dépendance serveur : lu aussi par le navigateur (bandeaux, écran Abonnement).
 */
import { readCompanyPlan } from "@/domains/company/plan";
import { trialState, type TrialSubject } from "@/domains/company/trial";
import { PARIS_TIME_ZONE, formatCalendarDate, parseCalendarDate, zonedTodayDate } from "@/lib/time/paris";

/** Données gardées en lecture seule après la fin d'un abonnement, puis supprimées (décision du 28 décembre 2026, CGV). */
export const DATA_KEPT_AFTER_END_MONTHS = 3;

export type ReadOnlyReason = "TRIAL_ENDED" | "SUBSCRIPTION_ENDED";

export interface ReadOnlyState {
  reason: ReadOnlyReason;
  /** Dernier jour d'essai ou jour de fin de l'abonnement (AAAA-MM-JJ, fuseau du fournisseur). */
  since: string;
}

/** Pourquoi l'entreprise est en lecture seule, ou `null` si elle peut travailler. */
export function readOnlyState(company: TrialSubject | null | undefined, now: Date = new Date()): ReadOnlyState | null {
  if (!company) return null;
  // Pendant l'essai, seul l'essai compte (un premier paiement raté ne le raccourcit pas).
  if (company.status === "TRIAL") {
    const trial = trialState(company, now);
    return trial?.ended ? { reason: "TRIAL_ENDED", since: trial.lastDay } : null;
  }
  const { source, endedAt } = readCompanyPlan(company.settings).billing;
  if (source !== "stripe" || !endedAt) return null;
  return {
    reason: "SUBSCRIPTION_ENDED",
    since: formatCalendarDate(zonedTodayDate(new Date(endedAt), company.timezone || PARIS_TIME_ZONE)),
  };
}

/**
 * Dernier jour où les données d'un abonnement terminé sont gardées (AAAA-MM-JJ) : même jour trois mois plus
 * tard, ramené à la fin du mois s'il n'existe pas (30 novembre → 28 février). Un essai sans offre n'a pas de date.
 */
export function dataKeptUntil(state: ReadOnlyState | null | undefined): string | null {
  const end = state?.reason === "SUBSCRIPTION_ENDED" ? parseCalendarDate(state.since) : null;
  if (!end) return null;
  const month = end.month - 1 + DATA_KEPT_AFTER_END_MONTHS;
  const lastDay = new Date(Date.UTC(end.year, month + 1, 0));
  return formatCalendarDate({ year: lastDay.getUTCFullYear(), month: lastDay.getUTCMonth() + 1, day: Math.min(end.day, lastDay.getUTCDate()) });
}
