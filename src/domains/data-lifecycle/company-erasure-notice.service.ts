/**
 * STRIPE-1, CGU-1 (ENF-04) — e-mails au gérant avant la suppression des données d'un abonnement terminé ou d'un essai
 * sans offre, 30 jours puis 7 jours avant. Une clé de tâche par entreprise, fin, avis et compte : jamais deux fois le
 * même, sauf le dernier avis quand il est devenu trop ancien (`ERASURE_NOTICE_VALID_DAYS`).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { DATA_KEPT_AFTER_END_MONTHS } from "@/domains/company/read-only";
import { dayNumber, formatTrialDay, type TrialSubject } from "@/domains/company/trial";
import { companyManagers, type TrialNoticeDeps } from "@/domains/company/trial-notice.service";
import {
  ERASURE_NOTICE_DAYS,
  ERASURE_NOTICE_VALID_DAYS,
  announcedLastDay,
  companyErasureEnabled,
  erasureNoticeFor,
  erasureSchedule,
  isDemoCompany,
  withFullNotice,
  type ErasureNotice,
  type ErasureSchedule,
} from "@/domains/data-lifecycle/company-erasure";
import { erasureStateBlocker } from "@/domains/data-lifecycle/company-erasure-blocker";
import { SKIPPED_JOB_PREFIX, enqueueOperationJob, skippedJobError } from "@/domains/operations/operation-job.service";
import { sendTransactionalEmail } from "@/lib/email/transactional-email";
import { PARIS_TIME_ZONE, formatCalendarDate, parseCalendarDate, zonedTodayDate } from "@/lib/time/paris";

export type ErasureNoticeDb = Pick<PrismaClient, "company" | "user" | "role" | "operationJob" | "auditLog">;

const noticeKey = (companyId: string, endedOn: string, notice: ErasureNotice) => `stripe1-erasure:${companyId}:${endedOn}:${notice}:`;

const daysBetween = (from: string, to: string) => dayNumber(parseCalendarDate(to)!) - dayNumber(parseCalendarDate(from)!);

/** Jours (AAAA-MM-JJ, du plus ancien au plus récent) où cet avis est réellement parti. Un e-mail non envoyé (envoi coupé) ne compte pas. */
async function sentNoticeDays(db: Pick<ErasureNoticeDb, "operationJob">, company: { id: string; timezone?: string | null }, endedOn: string, notice: ErasureNotice) {
  const jobs = await db.operationJob.findMany({
    where: { companyId: company.id, jobKey: { startsWith: noticeKey(company.id, endedOn, notice) }, status: "SUCCEEDED" },
    select: { completedAt: true, lastError: true },
  });
  return jobs
    .flatMap((job) => (!job.lastError && job.completedAt ? [formatCalendarDate(zonedTodayDate(job.completedAt, company.timezone || PARIS_TIME_ZONE))] : []))
    .sort();
}

/** Calendrier tenant compte des avis déjà partis (`withFullNotice`). `announced` : le premier avis est parti. */
export async function announcedSchedule(
  db: Pick<ErasureNoticeDb, "operationJob">,
  company: { id: string; timezone?: string | null },
  schedule: ErasureSchedule
): Promise<{ schedule: ErasureSchedule; announced: boolean }> {
  const [first] = await sentNoticeDays(db, company, schedule.endedOn, 30);
  return { schedule: withFullNotice(schedule, first ?? null), announced: first !== undefined };
}

export async function queueErasureNotice(db: ErasureNoticeDb, company: { id: string; timezone?: string | null }, schedule: ErasureSchedule): Promise<string[]> {
  const notice = erasureNoticeFor(schedule.daysLeft);
  if (!notice) return [];
  const companyId = company.id;
  const last = notice === 7 ? (await sentNoticeDays(db, company, schedule.endedOn, 7)).at(-1) : undefined;
  const renewal = last && daysBetween(last, schedule.today) > ERASURE_NOTICE_VALID_DAYS ? `:${schedule.today}` : "";
  const jobIds: string[] = [];
  for (const user of await companyManagers(db, companyId)) {
    const job = await enqueueOperationJob(db, {
      jobKey: `${noticeKey(companyId, schedule.endedOn, notice)}${user.id}${renewal}`,
      type: "CLIENT_NOTIFICATION",
      companyId,
      payload: { kind: "ERASURE_NOTICE", companyId, userId: user.id, endedOn: schedule.endedOn },
    });
    // Avis passé sans envoi (e-mails coupés à ce moment-là) : il repart, sinon la suppression resterait bloquée.
    const retried = await db.operationJob.updateMany({
      where: { id: job.id, status: "SUCCEEDED", lastError: { startsWith: SKIPPED_JOB_PREFIX } },
      data: { status: "PENDING", attempts: 0, lastError: null, completedAt: null, nextAttemptAt: new Date() },
    });
    if (job.status === "PENDING" || retried.count) jobIds.push(job.id);
  }
  return jobIds;
}

/** Vrai si un gérant a reçu le dernier avis depuis au moins 7 jours, et pas depuis trop longtemps. */
export async function erasureNoticeServed(
  db: Pick<ErasureNoticeDb, "operationJob">,
  company: TrialSubject & { id: string },
  schedule: ErasureSchedule
): Promise<boolean> {
  return (await sentNoticeDays(db, company, schedule.endedOn, 7)).some((day) => {
    const age = daysBetween(day, schedule.today);
    return age >= ERASURE_NOTICE_DAYS && age <= ERASURE_NOTICE_VALID_DAYS;
  });
}

/** Envoi de l'avis ; rien si une offre a été prise, si une autre fin l'a remplacé ou si la suppression est coupée. */
export async function deliverErasureNoticeJob(
  rawPayload: Prisma.JsonValue,
  jobKey: string,
  deps: Omit<TrialNoticeDeps, "db"> & { db?: ErasureNoticeDb; enabled?: boolean }
): Promise<void> {
  const payload = (rawPayload ?? {}) as { companyId?: unknown; userId?: unknown; endedOn?: unknown };
  if (typeof payload.companyId !== "string" || typeof payload.userId !== "string") throw new Error("ERASURE_NOTICE_PAYLOAD_INVALID");
  if (!(deps.enabled ?? companyErasureEnabled())) throw skippedJobError("ERASURE_DISABLED");
  const db = deps.db ?? (prisma as unknown as ErasureNoticeDb);
  const now = deps.now ?? new Date();
  const company = await db.company.findUnique({
    where: { id: payload.companyId },
    select: { id: true, name: true, status: true, createdAt: true, timezone: true, settings: true },
  });
  const due = erasureSchedule(company, now);
  if (!company || !due || due.endedOn !== payload.endedOn || isDemoCompany(company)) throw skippedJobError("ERASURE_NOT_DUE");
  const isTrial = due.reason === "TRIAL_ENDED";
  if (isTrial && (await erasureStateBlocker(db, company, due.reason, now))) throw skippedJobError("ERASURE_BLOCKED");
  const { schedule } = await announcedSchedule(db, company, due);
  const user = (await companyManagers(db, payload.companyId)).find((candidate) => candidate.id === payload.userId);
  if (!user) throw skippedJobError("NO_RECIPIENT");

  const appUrl = (deps.appUrl ?? process.env.NEXT_PUBLIC_APP_URL)?.replace(/\/+$/, "");
  const lastDay = formatTrialDay(announcedLastDay(schedule, now, company.timezone));
  const sent = await (deps.send ?? sendTransactionalEmail)({
    companyId: payload.companyId,
    to: user.email,
    fromAnnona: true,
    subject: `Vos données Annona sont gardées jusqu'au ${lastDay}`,
    text: [
      `Bonjour ${user.firstName},`,
      `${isTrial ? `Votre essai d'Annona pour ${company.name} s'est terminé le ${formatTrialDay(schedule.endedOn)}, sans offre choisie` : `L'abonnement de ${company.name} a pris fin le ${formatTrialDay(schedule.endedOn)}`}. Ses données sont gardées ${DATA_KEPT_AFTER_END_MONTHS} mois, puis supprimées. Le dernier jour est le ${lastDay}.`,
      "Seront supprimés : vos clients, produits, commandes et tournées, et tous les comptes de connexion, le vôtre compris. Nous archivons vos factures 10 ans, durée légale, mais vous n'y aurez plus accès.",
      `Avant cette date, téléchargez vos factures et une copie de vos données dans Paramètres › Abonnement${appUrl ? ` : ${appUrl}/settings/subscription` : "."}`,
      "Pour tout garder et reprendre les commandes, choisissez une offre sur la même page.",
    ].join("\n\n"),
    idempotencyKey: jobKey,
    replayWindowStart: deps.replayWindowStart,
    freezeContent: deps.freezeContent,
  });
  if (sent.status === "disabled") throw skippedJobError("EMAIL_DISABLED");
}
