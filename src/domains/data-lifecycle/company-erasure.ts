/**
 * STRIPE-1, CGU-1 (ENF-04) — quand supprimer les données d'une entreprise dont l'abonnement est terminé ou l'essai
 * fini sans offre : trois mois après (décisions d'Orso des 28 et 29 décembre 2026, CGV), jamais sans un avis reçu au
 * moins 7 jours avant. Un essai reçoit toujours ses deux avis en entier (`withFullNotice`).
 *
 * Désactivé tant que `COMPANY_DATA_ERASURE` ne vaut pas `on` : rien n'est annoncé ni supprimé.
 * Règles pures ; la suppression est dans `company-erasure.service.ts`.
 */
import { dataKeptUntil, readOnlyState, type ReadOnlyReason } from "@/domains/company/read-only";
import { dayNumber, type TrialSubject } from "@/domains/company/trial";
import { PARIS_TIME_ZONE, addCalendarDays, formatCalendarDate, parseCalendarDate, zonedTodayDate } from "@/lib/time/paris";

export function companyErasureEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.COMPANY_DATA_ERASURE === "on";
}

export interface ErasureSchedule {
  reason: ReadOnlyReason;
  /** Jour du calcul, dans le fuseau de l'entreprise (AAAA-MM-JJ). */
  today: string;
  /** Dernier jour de l'abonnement ou de l'essai (AAAA-MM-JJ). */
  endedOn: string;
  /** Dernier jour où les données sont gardées. */
  keptUntil: string;
  /** Jours restants, aujourd'hui compris ; 0 : à supprimer. */
  daysLeft: number;
}

const dayOf = (date: string) => dayNumber(parseCalendarDate(date)!);
const daysLeftUntil = (keptUntil: string, today: string) => Math.max(0, dayOf(keptUntil) + 1 - dayOf(today));

/** Entreprise fictive (démo publique, anciennes démos, seed) : jamais concernée. */
export function isDemoCompany(company: { id: string; settings?: unknown }): boolean {
  return company.id.startsWith("demopool_") || (company.settings as { demo?: unknown } | null | undefined)?.demo === true;
}

/** Calendrier de suppression, ou `null` si ni l'abonnement ni l'essai n'est terminé. */
export function erasureSchedule(company: TrialSubject | null | undefined, now: Date): ErasureSchedule | null {
  const state = readOnlyState(company, now);
  const keptUntil = dataKeptUntil(state);
  if (!state || !keptUntil) return null;
  const today = formatCalendarDate(zonedTodayDate(now, company?.timezone || PARIS_TIME_ZONE));
  return { reason: state.reason, today, endedOn: state.since, keptUntil, daysLeft: daysLeftUntil(keptUntil, today) };
}

/**
 * Essai : la suppression attend 30 jours pleins après le premier avis réellement parti (`firstNoticeOn`, `null` s'il
 * n'y en a pas encore). Un essai fini avant cette règle, ou avant son activation, a donc ses deux avis comme les autres.
 */
export function withFullNotice(schedule: ErasureSchedule, firstNoticeOn: string | null): ErasureSchedule {
  if (schedule.reason !== "TRIAL_ENDED") return schedule;
  const earliest = formatCalendarDate(addCalendarDays(parseCalendarDate(firstNoticeOn ?? schedule.today)!, FIRST_NOTICE_DAYS - 1));
  // Dates AAAA-MM-JJ : l'ordre du texte est celui du calendrier.
  const keptUntil = earliest > schedule.keptUntil ? earliest : schedule.keptUntil;
  return { ...schedule, keptUntil, daysLeft: daysLeftUntil(keptUntil, schedule.today) };
}

/** Avis au gérant : 30 jours puis 7 jours avant. Le second est obligatoire, même en retard. */
export type ErasureNotice = 30 | 7;
export const ERASURE_NOTICE_DAYS = 7;
const FIRST_NOTICE_DAYS = 30;
/** Au-delà, le dernier avis est trop ancien (suppression longtemps bloquée) : un autre part, et 7 jours recommencent. */
export const ERASURE_NOTICE_VALID_DAYS = 30;

export function erasureNoticeFor(daysLeft: number): ErasureNotice | null {
  if (daysLeft <= ERASURE_NOTICE_DAYS) return 7;
  return daysLeft <= FIRST_NOTICE_DAYS ? 30 : null;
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
