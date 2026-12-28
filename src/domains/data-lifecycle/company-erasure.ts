/**
 * STRIPE-1 (ENF-04) — quand supprimer les données d'une entreprise dont l'abonnement est terminé : trois mois
 * après la fin (décision d'Orso du 28 décembre 2026, CGV), jamais sans un avis reçu au moins 7 jours avant.
 *
 * Désactivé tant que `COMPANY_DATA_ERASURE` ne vaut pas `on` : rien n'est annoncé ni supprimé.
 * Règles pures ; la suppression est dans `company-erasure.service.ts`.
 */
import { dataKeptUntil, readOnlyState } from "@/domains/company/read-only";
import { dayNumber, type TrialSubject } from "@/domains/company/trial";
import { PARIS_TIME_ZONE, addCalendarDays, formatCalendarDate, parseCalendarDate, zonedTodayDate } from "@/lib/time/paris";

export function companyErasureEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.COMPANY_DATA_ERASURE === "on";
}

export interface ErasureSchedule {
  /** Dernier jour de l'abonnement (AAAA-MM-JJ). */
  endedOn: string;
  /** Dernier jour où les données sont gardées. */
  keptUntil: string;
  /** Jours restants, aujourd'hui compris ; 0 : à supprimer. */
  daysLeft: number;
}

/** Calendrier de suppression, ou `null` si l'abonnement n'est pas terminé (essai compris). */
export function erasureSchedule(company: TrialSubject | null | undefined, now: Date): ErasureSchedule | null {
  const state = readOnlyState(company, now);
  const keptUntil = dataKeptUntil(state);
  if (!state || !keptUntil) return null;
  const today = zonedTodayDate(now, company?.timezone || PARIS_TIME_ZONE);
  return { endedOn: state.since, keptUntil, daysLeft: Math.max(0, dayNumber(parseCalendarDate(keptUntil)!) + 1 - dayNumber(today)) };
}

/** Avis au gérant : 30 jours puis 7 jours avant. Le second est obligatoire, même en retard. */
export type ErasureNotice = 30 | 7;
export const ERASURE_NOTICE_DAYS = 7;

export function erasureNoticeFor(daysLeft: number): ErasureNotice | null {
  if (daysLeft <= ERASURE_NOTICE_DAYS) return 7;
  return daysLeft <= 30 ? 30 : null;
}

/** Dernier jour annoncé au gérant : la date prévue, ou 7 jours pleins si l'avis part en retard. */
export function announcedLastDay(schedule: ErasureSchedule, now: Date, timeZone?: string | null): string {
  if (schedule.daysLeft >= ERASURE_NOTICE_DAYS) return schedule.keptUntil;
  return formatCalendarDate(addCalendarDays(zonedTodayDate(now, timeZone || PARIS_TIME_ZONE), ERASURE_NOTICE_DAYS - 1));
}

/** Trace gardée dans `Company.settings.dataErasure`, avec ce qui reste à retirer hors de la base. */
export interface CompanyErasure {
  erasedAt: string;
  /** Comptes de connexion Supabase encore à supprimer. */
  authIds: string[];
  /** Photos d'incident et de produits encore à supprimer. */
  filesPending: boolean;
}

export function companyErasure(settings: unknown): CompanyErasure | null {
  const raw = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>).dataErasure : null;
  if (!raw || typeof raw !== "object") return null;
  const { erasedAt, authIds, filesPending } = raw as Partial<CompanyErasure>;
  if (typeof erasedAt !== "string") return null;
  return { erasedAt, authIds: Array.isArray(authIds) ? authIds.filter((id) => typeof id === "string") : [], filesPending: filesPending === true };
}
