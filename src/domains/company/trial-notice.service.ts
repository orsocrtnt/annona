/**
 * STRIPE-1 (PLA-05) — e-mails de fin d'essai au gérant, 7 jours puis 1 jour avant la lecture seule. Mis en
 * file une fois par jour par `/api/cron/billing` ; une clé de tâche par entreprise, avis et compte : jamais
 * deux fois le même. Le bandeau dans l'application (`trial-banner.tsx`) dit la même chose, sans e-mail.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { DATA_KEPT_AFTER_END_MONTHS } from "@/domains/company/read-only";
import { TRIAL_DAYS, formatTrialDay, trialNoticeFor, trialState } from "@/domains/company/trial";
import { enqueueOperationJob, skippedJobError } from "@/domains/operations/operation-job.service";
import { sendTransactionalEmail, type EmailContentFreezer, type ReplayWindowStart } from "@/lib/email/transactional-email";
import { NOT_DEMO_COMPANY } from "@/lib/demo/demo-constants";
import { miniAdminModules } from "@/lib/permissions/mini-admin";

export type TrialNoticeDb = Pick<PrismaClient, "company" | "user" | "role" | "operationJob">;
const defaultDb = () => prisma as unknown as TrialNoticeDb;

/** Gérants actifs de l'entreprise : un mini admin ne reçoit pas les avis de l'abonnement. */
export async function companyManagers(db: Pick<TrialNoticeDb, "user" | "role">, companyId: string) {
  const roles = await db.role.findMany({ where: { systemRole: "ADMIN" }, select: { id: true } });
  const users = await db.user.findMany({
    where: { companyId, status: "ACTIVE", roleId: { in: roles.map((role) => role.id) } },
    select: { id: true, email: true, firstName: true, settings: true },
  });
  return users.filter((user) => miniAdminModules({ settings: user.settings, role: { systemRole: "ADMIN" } }) === null);
}

export async function queueTrialNotices(options: { now?: Date; db?: TrialNoticeDb } = {}): Promise<{ queued: number; jobIds: string[] }> {
  const now = options.now ?? new Date();
  const db = options.db ?? defaultDb();
  const companies = await db.company.findMany({
    where: { status: "TRIAL", ...NOT_DEMO_COMPANY },
    select: { id: true, status: true, createdAt: true, timezone: true, settings: true },
  });
  const jobIds: string[] = [];
  for (const company of companies) {
    const trial = trialState(company, now);
    const notice = trial ? trialNoticeFor(trial.daysLeft) : null;
    if (!notice) continue;
    for (const user of await companyManagers(db, company.id)) {
      const job = await enqueueOperationJob(db, {
        jobKey: `pla05-trial:${company.id}:${notice}:${user.id}`,
        type: "CLIENT_NOTIFICATION",
        companyId: company.id,
        payload: { kind: "TRIAL_NOTICE", companyId: company.id, userId: user.id },
      });
      if (job.status === "PENDING") jobIds.push(job.id);
    }
  }
  return { queued: jobIds.length, jobIds };
}

export interface TrialNoticeDeps {
  db?: TrialNoticeDb;
  send?: typeof sendTransactionalEmail;
  now?: Date;
  appUrl?: string;
  replayWindowStart: ReplayWindowStart;
  freezeContent?: EmailContentFreezer;
}

/** Envoi de l'avis ; rien si une offre a été prise ou si l'essai est déjà terminé. */
export async function deliverTrialNoticeJob(rawPayload: Prisma.JsonValue, jobKey: string, deps: TrialNoticeDeps): Promise<void> {
  const payload = (rawPayload ?? {}) as { companyId?: unknown; userId?: unknown };
  if (typeof payload.companyId !== "string" || typeof payload.userId !== "string") throw new Error("TRIAL_NOTICE_PAYLOAD_INVALID");
  const db = deps.db ?? defaultDb();
  const company = await db.company.findUnique({
    where: { id: payload.companyId },
    select: { name: true, status: true, createdAt: true, timezone: true, settings: true },
  });
  const trial = trialState(company, deps.now ?? new Date());
  if (!company || !trial || trial.ended) return;
  const user = (await companyManagers(db, payload.companyId)).find((candidate) => candidate.id === payload.userId);
  if (!user) return;

  const appUrl = (deps.appUrl ?? process.env.NEXT_PUBLIC_APP_URL)?.replace(/\/+$/, "");
  const day = formatTrialDay(trial.lastDay);
  const sent = await (deps.send ?? sendTransactionalEmail)({
    companyId: payload.companyId,
    to: user.email,
    fromAnnona: true,
    subject: trial.daysLeft === 1 ? "Dernier jour de votre essai Annona" : `Votre essai Annona se termine dans ${trial.daysLeft} jours`,
    text: [
      `Bonjour ${user.firstName},`,
      `L'essai de ${TRIAL_DAYS} jours de ${company.name} se termine le ${day} au soir.`,
      `Ensuite, Annona passe en lecture seule : aucune nouvelle commande ne peut être passée, par vous ou par vos clients, tant qu'une offre n'est pas choisie. Sans offre, vos données sont gardées ${DATA_KEPT_AFTER_END_MONTHS} mois, puis supprimées.`,
      `Pour continuer sans interruption, choisissez votre offre dans Paramètres › Abonnement${appUrl ? ` : ${appUrl}/settings/subscription` : "."}`,
    ].join("\n\n"),
    idempotencyKey: jobKey,
    replayWindowStart: deps.replayWindowStart,
    freezeContent: deps.freezeContent,
  });
  if (sent.status === "disabled") throw skippedJobError("EMAIL_DISABLED");
}
