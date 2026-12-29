/**
 * STRIPE-1, CGU-1 (ENF-04) — e-mails au gérant avant la suppression des données d'un abonnement terminé ou d'un essai
 * sans offre, 30 jours puis 7 jours avant. Une clé de tâche par entreprise, fin, avis et compte : jamais deux fois le
 * même, sauf le dernier avis quand il est devenu trop ancien (`ERASURE_NOTICE_VALID_DAYS`).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { ACCESS_AUDIT_ENTITY } from "@/domains/admin/account-access.service";
import { DATA_KEPT_AFTER_END_MONTHS } from "@/domains/company/read-only";
import { dayNumber, formatTrialDay } from "@/domains/company/trial";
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

type NoticeCompany = { id: string; timezone?: string | null };

/** Jours (AAAA-MM-JJ, du plus ancien au plus récent) où cet avis est réellement parti. Un e-mail non envoyé (envoi coupé) ne compte pas. */
function sentDays(company: NoticeCompany, jobs: Array<{ status: string; completedAt: Date | null; lastError: string | null }>): string[] {
  return jobs
    .flatMap((job) =>
      job.status === "SUCCEEDED" && !job.lastError && job.completedAt ? [formatCalendarDate(zonedTodayDate(job.completedAt, company.timezone || PARIS_TIME_ZONE))] : []
    )
    .sort();
}

const noticeJobs = (db: Pick<ErasureNoticeDb, "operationJob">, companyId: string, endedOn: string, notice: ErasureNotice) =>
  db.operationJob.findMany({
    where: { companyId, jobKey: { startsWith: noticeKey(companyId, endedOn, notice) } },
    select: { id: true, jobKey: true, status: true, completedAt: true, lastError: true },
  });

/** Calendrier tenant compte des avis déjà partis (`withFullNotice`). `announced` : le premier avis est parti. */
export async function announcedSchedule(
  db: Pick<ErasureNoticeDb, "operationJob">,
  company: NoticeCompany,
  schedule: ErasureSchedule
): Promise<{ schedule: ErasureSchedule; announced: boolean }> {
  const [first] = sentDays(company, await noticeJobs(db, company.id, schedule.endedOn, 30));
  return { schedule: withFullNotice(schedule, first ?? null), announced: first !== undefined };
}

/**
 * Dernier avis de chaque gérant actif : sa tâche la plus récente, et s'il vaut encore. Il ne vaut plus au bout de
 * `ERASURE_NOTICE_VALID_DAYS` jours, ni si l'accès de l'entreprise ou du compte a été coupé puis rétabli depuis : le
 * gérant ne pouvait pas récupérer ses données pendant ce temps.
 */
async function managerNotices(db: ErasureNoticeDb, company: NoticeCompany, schedule: ErasureSchedule, notice: ErasureNotice) {
  const jobs = await noticeJobs(db, company.id, schedule.endedOn, notice);
  const restored = await db.auditLog.findMany({ where: { companyId: company.id, entityType: ACCESS_AUDIT_ENTITY }, select: { entityId: true, createdAt: true } });
  return (await companyManagers(db, company.id)).map((user) => {
    const key = `${noticeKey(company.id, schedule.endedOn, notice)}${user.id}`;
    // Une clé renouvelée porte sa date à la fin : l'ordre du texte est celui du temps.
    const last = jobs.filter((job) => job.jobKey === key || job.jobKey.startsWith(`${key}:`)).sort((x, y) => (x.jobKey < y.jobKey ? -1 : 1)).at(-1);
    const sentOn = last ? sentDays(company, [last])[0] : undefined;
    const age = sentOn ? daysBetween(sentOn, schedule.today) : null;
    const cut = Boolean(last?.completedAt && restored.some((entry) => [company.id, user.id].includes(entry.entityId) && entry.createdAt >= last.completedAt!));
    return { user, key, last, age, expired: age !== null && notice === 7 && (cut || age > ERASURE_NOTICE_VALID_DAYS) };
  });
}

/** Met les avis dus en file. `renew` : faux quand la suppression est bloquée, un avis périmé n'est alors pas répété. */
export async function queueErasureNotice(db: ErasureNoticeDb, company: NoticeCompany, schedule: ErasureSchedule, renew = true): Promise<string[]> {
  const notice = erasureNoticeFor(schedule.daysLeft);
  if (!notice) return [];
  const companyId = company.id;
  const jobIds: string[] = [];
  const notices = await managerNotices(db, company, schedule, notice);
  // Un gérant injoignable bloque la suppression : ne pas répéter aux autres une date qui ne sera pas tenue.
  const everyoneTold = notices.every(({ age }) => age !== null);
  for (const { user, key, last, expired } of notices) {
    // Avis périmé, ou envoi abandonné après ses essais : nouvelle tâche, donc nouveau texte et nouvelle date.
    const again = last && ((expired && renew && everyoneTold) || last.status === "FAILED");
    const job = await enqueueOperationJob(db, {
      jobKey: again ? `${key}:${schedule.today}` : (last?.jobKey ?? key),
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

/** Vrai si chaque gérant actif a reçu le dernier avis depuis au moins 7 jours, et s'il vaut encore : la date annoncée à chacun est tenue. */
export async function erasureNoticeServed(db: ErasureNoticeDb, company: NoticeCompany, schedule: ErasureSchedule): Promise<boolean> {
  const notices = await managerNotices(db, company, schedule, 7);
  return notices.length > 0 && notices.every(({ age, expired }) => age !== null && age >= ERASURE_NOTICE_DAYS && !expired);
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
