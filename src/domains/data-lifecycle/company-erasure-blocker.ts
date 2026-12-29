/**
 * STRIPE-1, CGU-1 (ENF-04) — ce qui interdit de supprimer (et, pour un essai, d'annoncer la suppression) même quand la
 * date est passée. Au moindre doute, rien n'est supprimé : le passage quotidien le signale et l'équipe regarde.
 */
import type { PrismaClient } from "@prisma/client";
import { companyPlanSchema, readCompanyPlan } from "@/domains/company/plan";
import type { ReadOnlyReason } from "@/domains/company/read-only";
import { lastAcceptance } from "@/domains/legal/terms";

/**
 * - `ACCESS_CLOSED` : entreprise suspendue ou désactivée par l'équipe, son gérant ne peut pas récupérer ses données ;
 * - `TEAM_ACCOUNT` : l'entreprise porte un compte de l'équipe Annona ;
 * - `PLAN_UNREADABLE` : offre enregistrée illisible, elle pourrait être payée ;
 * - `SUBSCRIPTION_OPEN` : un abonnement existe encore chez Stripe (impayé, premier paiement en attente…) ;
 * - `PAYMENT_PENDING` : paiement commencé ou offre modifiée il y a moins de `PAYMENT_QUIET_DAYS` jours ;
 * - `TEAM_OFFER` : essai pour lequel l'équipe a déjà réglé une offre à la main ;
 * - `NOTICE_MISSING` : aucun gérant n'a reçu les avis dans les délais.
 */
export type ErasureBlocker =
  | "ACCESS_CLOSED"
  | "TEAM_ACCOUNT"
  | "PLAN_UNREADABLE"
  | "SUBSCRIPTION_OPEN"
  | "PAYMENT_PENDING"
  | "TEAM_OFFER"
  | "NOTICE_MISSING";

/** Large exprès : un prélèvement SEPA met plusieurs jours, et l'annonce de Stripe peut arriver en retard. */
export const PAYMENT_QUIET_DAYS = 30;

export type ErasureBlockerDb = Pick<PrismaClient, "auditLog" | "role" | "user">;

function planUnreadable(settings: unknown): boolean {
  if (settings === null || settings === undefined) return false;
  if (typeof settings !== "object" || Array.isArray(settings)) return true;
  const plan = (settings as Record<string, unknown>).plan;
  return plan !== undefined && plan !== null && !companyPlanSchema.safeParse(plan).success;
}

/** Une date illisible compte comme récente. */
function isRecent(date: string | null | undefined, now: Date): boolean {
  return Boolean(date) && !(now.getTime() - Date.parse(date!) >= PAYMENT_QUIET_DAYS * 86_400_000);
}

/** L'offre réglée par l'équipe peut avoir été recouverte par un paiement en ligne jamais abouti : seul le journal la montre encore. */
async function teamOffer(db: ErasureBlockerDb, companyId: string): Promise<boolean> {
  const changes = await db.auditLog.findMany({ where: { companyId, entityType: "CompanyPlan" }, select: { actorId: true, after: true } });
  return changes.some(({ actorId, after }) => {
    const source = (after as { source?: unknown } | null)?.source;
    return source === "manual" || (actorId !== null && source === "stripe");
  });
}

/** Ce qui bloque, avis mis à part ; `null` si rien ne s'oppose à la suppression. */
export async function erasureStateBlocker(
  db: ErasureBlockerDb,
  company: { id: string; status: string; settings: unknown },
  reason: ReadOnlyReason,
  now: Date
): Promise<Exclude<ErasureBlocker, "NOTICE_MISSING"> | null> {
  if (company.status !== (reason === "TRIAL_ENDED" ? "TRIAL" : "ACTIVE")) return "ACCESS_CLOSED";
  const teamRoles = await db.role.findMany({ where: { systemRole: "SUPER_ADMIN" }, select: { id: true } });
  if (await db.user.count({ where: { companyId: company.id, roleId: { in: teamRoles.map((role) => role.id) } } })) return "TEAM_ACCOUNT";
  if (planUnreadable(company.settings)) return "PLAN_UNREADABLE";
  const { billing } = readCompanyPlan(company.settings);
  // Tout statut Stripe autre que « terminé », même inconnu, bloque. Un premier paiement expiré
  // (`incomplete_expired`) bloque aussi : la page de paiement refuse encore d'en ouvrir un autre, le gérant ne pourrait rien sauver.
  const neverPaid = !billing.stripeSubscriptionId && !billing.subscriptionStatus;
  if (billing.subscriptionStatus !== "canceled" && !(reason === "TRIAL_ENDED" && neverPaid)) return "SUBSCRIPTION_OPEN";
  if (isRecent(billing.updatedAt, now) || isRecent(lastAcceptance("cgv", company.settings)?.acceptedAt, now)) return "PAYMENT_PENDING";
  if (reason === "TRIAL_ENDED" && (await teamOffer(db, company.id))) return "TEAM_OFFER";
  return null;
}
