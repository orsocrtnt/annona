/**
 * STRIPE-1 (PLA-04, PLA-05) — lecture et enregistrement de l'offre d'un fournisseur (`Company.settings.plan`)
 * et blocage serveur des fonctions payantes. La grille et les règles pures sont dans `plan.ts`.
 */
import type { CompanyStatus, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";
import { updateSettingsWithClaim } from "@/lib/database/claimed-settings-update";
import {
  assertOption,
  companyPlanSchema,
  hasOption,
  readCompanyPlan,
  type CompanyPlan,
  type PlanBilling,
  type PlanOptionKey,
  type PlanOptions,
  type PlanTier,
} from "@/domains/company/plan";

export type CompanyPlanDb = Pick<PrismaClient, "company" | "auditLog">;
type PlanReadDb = Pick<PrismaClient, "company">;
const defaultDb = () => prisma as unknown as CompanyPlanDb;

async function loadSettings(db: PlanReadDb, companyId: string) {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { id: true, settings: true, updatedAt: true } });
  if (!company) throw new DomainRuleError(404, "Entreprise introuvable.", "COMPANY_NOT_FOUND");
  return company;
}

export async function getCompanyPlan(companyId: string, db: PlanReadDb = defaultDb()): Promise<CompanyPlan> {
  return readCompanyPlan((await loadSettings(db, companyId)).settings);
}

export async function companyHasOption(companyId: string, key: PlanOptionKey, db: PlanReadDb = defaultDb()): Promise<boolean> {
  return hasOption(await loadSettings(db, companyId), key);
}

/** Refuse (403 `OPTION_NOT_INCLUDED`) une route ou un service dont l'option n'est pas incluse. */
export async function assertCompanyOption(companyId: string, key: PlanOptionKey, db: PlanReadDb = defaultDb()): Promise<void> {
  assertOption(await loadSettings(db, companyId), key);
}

export interface CompanyPlanUpdate {
  tier?: PlanTier;
  options?: Partial<PlanOptions>;
  billing?: Partial<PlanBilling>;
  /** Statut de l'entreprise, écrit en même temps que l'offre (webhook de l'abonnement). */
  status?: CompanyStatus;
}

/** Changement calculé sur l'offre relue au moment d'écrire ; `null` : rien à enregistrer. */
export type CompanyPlanUpdater = (current: CompanyPlan, status: CompanyStatus) => CompanyPlanUpdate | null;

export interface PlanActor {
  userId: string | null;
  /** `manual` : super-administrateur ; `stripe` : webhook de l'abonnement. */
  source: "manual" | "stripe";
}

/**
 * Enregistre l'offre (fusion avec l'offre actuelle, forme validée par `companyPlanSchema`) ; les autres
 * réglages JSON sont gardés. Écriture par réclamation sur `updatedAt` (`updateSettingsWithClaim`).
 */
export async function saveCompanyPlan(
  companyId: string,
  change: CompanyPlanUpdate | CompanyPlanUpdater,
  actor: PlanActor,
  db: CompanyPlanDb = defaultDb(),
  now: Date = new Date()
): Promise<CompanyPlan> {
  let before: CompanyPlan = readCompanyPlan(null);
  let after: CompanyPlan = before;
  let status: CompanyStatus | undefined;
  let nextStatus: CompanyStatus | undefined;
  let changed = true;
  const outcome = await updateSettingsWithClaim({
    load: async () => {
      const row = await db.company.findUnique({ where: { id: companyId }, select: { settings: true, updatedAt: true, status: true } });
      status = row?.status;
      return row;
    },
    save: async (next, claim) =>
      !changed ||
      (
        await db.company.updateMany({
          where: { id: companyId, updatedAt: claim.expected },
          data: { settings: next as Prisma.InputJsonValue, updatedAt: claim.next, ...(nextStatus ? { status: nextStatus } : {}) },
        })
      ).count === 1,
    apply: (current) => {
      before = readCompanyPlan(current);
      after = before;
      const update = typeof change === "function" ? change(before, status ?? "ACTIVE") : change;
      changed = update !== null;
      if (!update) return current;
      nextStatus = update.status;
      const billing: PlanBilling = { ...before.billing, ...update.billing, updatedAt: now.toISOString() };
      // Une offre réglée à la main sur un abonnement Stripe reste « stripe » : le prochain événement la recalculera.
      // Abonnement terminé : aucun événement ne viendra plus, l'offre de l'équipe prend le relais et lève la lecture seule.
      if (!update.billing?.source) {
        billing.source = before.billing.source === "stripe" && !before.billing.endedAt ? "stripe" : actor.source;
        if (billing.source === "manual") billing.endedAt = null;
        // Réglée pendant un premier prélèvement : si la banque le refuse, c'est cette offre de l'équipe qui reste.
        if (billing.beforeFirstPayment) {
          billing.beforeFirstPayment = { status: "ACTIVE", tier: update.tier ?? before.tier, options: { ...before.options, ...update.options }, source: "manual", endedAt: null };
        }
      }
      after = companyPlanSchema.parse({ tier: update.tier ?? before.tier, options: { ...before.options, ...update.options }, billing });
      return { ...current, plan: after };
    },
  });
  if (outcome === "missing") throw new DomainRuleError(404, "Entreprise introuvable.", "COMPANY_NOT_FOUND");
  if (!changed) return before;
  await db.auditLog.create({
    data: {
      companyId,
      actorId: actor.userId,
      entityType: "CompanyPlan",
      entityId: companyId,
      action: "UPDATE",
      before: { tier: before.tier, options: before.options, source: before.billing.source } as unknown as Prisma.InputJsonObject,
      after: { tier: after.tier, options: after.options, source: after.billing.source } as unknown as Prisma.InputJsonObject,
    },
  });
  return after;
}
