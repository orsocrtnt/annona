/**
 * STRIPE-1 (ENF-04) — e-mails au gérant avant la suppression des données d'un abonnement terminé, 30 jours puis
 * 7 jours avant. Une clé de tâche par entreprise, fin d'abonnement, avis et compte : jamais deux fois le même.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { DATA_KEPT_AFTER_END_MONTHS } from "@/domains/company/read-only";
import { dayNumber, formatTrialDay, type TrialSubject } from "@/domains/company/trial";
import { companyManagers, type TrialNoticeDeps } from "@/domains/company/trial-notice.service";
import {
  ERASURE_NOTICE_DAYS,
  announcedLastDay,
  companyErasureEnabled,
  erasureNoticeFor,
  erasureSchedule,
  type ErasureNotice,
  type ErasureSchedule,
} from "@/domains/data-lifecycle/company-erasure";
import { SKIPPED_JOB_PREFIX, enqueueOperationJob, skippedJobError } from "@/domains/operations/operation-job.service";
import { sendTransactionalEmail } from "@/lib/email/transactional-email";
import { PARIS_TIME_ZONE, zonedTodayDate } from "@/lib/time/paris";

export type ErasureNoticeDb = Pick<PrismaClient, "company" | "user" | "role" | "operationJob">;

const noticeKey = (companyId: string, endedOn: string, notice: ErasureNotice) => `stripe1-erasure:${companyId}:${endedOn}:${notice}:`;

export async function queueErasureNotice(db: ErasureNoticeDb, companyId: string, schedule: ErasureSchedule): Promise<string[]> {
  const notice = erasureNoticeFor(schedule.daysLeft);
  if (!notice) return [];
  const jobIds: string[] = [];
  for (const user of await companyManagers(db, companyId)) {
    const job = await enqueueOperationJob(db, {
      jobKey: `${noticeKey(companyId, schedule.endedOn, notice)}${user.id}`,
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

/** Vrai si un gérant a reçu le dernier avis depuis au moins 7 jours. Un e-mail non envoyé (envoi coupé) ne compte pas. */
export async function erasureNoticeServed(
  db: Pick<ErasureNoticeDb, "operationJob">,
  company: TrialSubject & { id: string },
  schedule: ErasureSchedule,
  now: Date
): Promise<boolean> {
  const jobs = await db.operationJob.findMany({
    where: { companyId: company.id, jobKey: { startsWith: noticeKey(company.id, schedule.endedOn, 7) }, status: "SUCCEEDED" },
    select: { completedAt: true, lastError: true },
  });
  const timeZone = company.timezone || PARIS_TIME_ZONE;
  const today = dayNumber(zonedTodayDate(now, timeZone));
  return jobs.some((job) => !job.lastError && job.completedAt && today - dayNumber(zonedTodayDate(job.completedAt, timeZone)) >= ERASURE_NOTICE_DAYS);
}

/** Envoi de l'avis ; rien si l'abonnement a repris, si une autre fin l'a remplacé ou si la suppression est coupée. */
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
    select: { name: true, status: true, createdAt: true, timezone: true, settings: true },
  });
  const schedule = erasureSchedule(company, now);
  if (!company || !schedule || schedule.endedOn !== payload.endedOn) throw skippedJobError("ERASURE_NOT_DUE");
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
      `L'abonnement de ${company.name} a pris fin le ${formatTrialDay(schedule.endedOn)}. Ses données sont gardées ${DATA_KEPT_AFTER_END_MONTHS} mois, puis supprimées. Le dernier jour est le ${lastDay}.`,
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
