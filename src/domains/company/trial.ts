/**
 * STRIPE-1 (PLA-02, PLA-05) — essai gratuit d'un fournisseur inscrit seul (décision d'Orso du 23 décembre 2026) :
 * 30 jours, toutes options ouvertes, sans carte ; au 31e jour sans offre, lecture seule.
 *
 * L'essai se lit sur `Company.status = TRIAL` et `Company.createdAt` : pas de migration, pas de date à recopier.
 * Un paiement passe l'entreprise en ACTIVE (webhook Stripe) ; une offre réglée par l'équipe Annona
 * (`billing.source = manual`) lève la limite. Ouvrir la page de paiement sans payer ne change rien.
 *
 * Module sans dépendance serveur : lu aussi par le navigateur (bandeaux, écran Abonnement).
 */
import { readCompanyPlan } from "@/domains/company/plan";
import { PARIS_TIME_ZONE, addCalendarDays, formatCalendarDate, parseCalendarDate, zonedTodayDate, type CalendarDate } from "@/lib/time/paris";

export const TRIAL_DAYS = 30;

export interface TrialSubject {
  status?: string | null;
  createdAt?: Date | string | null;
  timezone?: string | null;
  settings?: unknown;
}

export interface TrialState {
  /** Dernier jour d'essai (AAAA-MM-JJ, fuseau du fournisseur), le 30e. */
  lastDay: string;
  /** Jours restants, aujourd'hui compris : 30 le jour de l'inscription, 1 le dernier jour, 0 ensuite. */
  daysLeft: number;
  /** Essai terminé sans offre : lecture seule. */
  ended: boolean;
}

const dayNumber = (date: CalendarDate) => Date.UTC(date.year, date.month - 1, date.day) / 86_400_000;

/** État de l'essai, ou `null` si l'entreprise n'est pas (ou plus) en essai. */
export function trialState(company: TrialSubject | null | undefined, now: Date = new Date()): TrialState | null {
  if (company?.status !== "TRIAL" || !company.createdAt) return null;
  if (readCompanyPlan(company.settings).billing.source === "manual") return null;
  const timeZone = company.timezone || PARIS_TIME_ZONE;
  const firstDay = zonedTodayDate(new Date(company.createdAt), timeZone);
  const daysLeft = Math.max(0, dayNumber(firstDay) + TRIAL_DAYS - dayNumber(zonedTodayDate(now, timeZone)));
  return { lastDay: formatCalendarDate(addCalendarDays(firstDay, TRIAL_DAYS - 1)), daysLeft, ended: daysLeft === 0 };
}

export function isTrialEnded(company: TrialSubject | null | undefined, now: Date = new Date()): boolean {
  return trialState(company, now)?.ended === true;
}

/** Avis au gérant : 7 jours puis 1 jour avant la fin. Un passage manqué est rattrapé le lendemain. */
export type TrialNotice = 7 | 1;

export function trialNoticeFor(daysLeft: number): TrialNotice | null {
  if (daysLeft === 1) return 1;
  return daysLeft > 1 && daysLeft <= 7 ? 7 : null;
}

/** « 30 décembre 2026 » à partir de `lastDay`. */
export function formatTrialDay(day: string): string {
  const date = parseCalendarDate(day);
  if (!date) return day;
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(date.year, date.month - 1, date.day))
  );
}
