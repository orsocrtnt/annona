/**
 * VITRINE-ADMIN (PLA-02, PLA-05) — inscriptions, essais, abonnements et revenus, pour le super-administrateur.
 *
 * Tout se lit dans l'entreprise (`status`, `createdAt`, `settings.plan`) : ni migration, ni appel à Stripe, dont le
 * webhook tient déjà l'offre à jour. Les démos publiques ne comptent pas. Un abonnement du compte Stripe de test
 * est montré comme tel et n'entre ni dans les abonnements actifs ni dans le revenu.
 */
import type { CompanyStatus } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { getSiteActivity, type SiteActivity } from "@/domains/admin/site-counters.service";
import { ADMIN_HOME_DAYS, parisDayKey, shiftDayKey } from "@/domains/admin/admin-home.service";
import { PLAN_OPTION_KEYS, PLAN_TIER_INFO, hasOngoingSubscription, planMonthlyTotal, readCompanyPlan } from "@/domains/company/plan";
import { trialState } from "@/domains/company/trial";
import { NOT_DEMO_COMPANY } from "@/lib/demo/demo-constants";

export type SubscriptionStateKey =
  | "REFUSED"
  | "TRIAL"
  | "TRIAL_ENDED"
  | "PENDING"
  | "SUBSCRIBED"
  | "ENDED"
  | "SUSPENDED"
  | "MANUAL"
  | "TEST"
  | "NONE";

/** Ordre du tableau : ce qui demande une action d'abord. */
const STATE_ORDER: readonly SubscriptionStateKey[] = ["REFUSED", "TRIAL", "TRIAL_ENDED", "PENDING", "SUBSCRIBED", "ENDED", "SUSPENDED", "MANUAL", "TEST", "NONE"];

export interface SubscriptionRow {
  id: string;
  name: string;
  createdAt: string;
  state: SubscriptionStateKey;
  /** Jours d'essai restants, aujourd'hui compris ; `null` hors essai. */
  daysLeft: number | null;
  /** Palier enregistré ; `null` tant qu'aucune offre n'est choisie. */
  tierLabel: string | null;
  optionCount: number;
  /** Prix mensuel de l'abonnement réel, en euros ; `null` sans abonnement réel en cours. */
  monthlyEuros: number | null;
}

export interface SubscriptionsDashboard {
  generatedAt: string;
  signupsLast30Days: number;
  trials: { running: number; endingWithin7Days: number; endedWithoutPlan: number };
  /** Abonnements réels en cours, paiement refusé compris. */
  activeSubscriptions: number;
  /** Revenu mensuel des abonnements réels payés. */
  monthlyEuros: number;
  /** Paiements refusés et montant mensuel des abonnements concernés. */
  refused: { count: number; monthlyEuros: number };
  series: Array<{ day: string; signups: number }>;
  rows: SubscriptionRow[];
}

export interface SubscriptionCompany {
  id: string;
  name: string;
  status: CompanyStatus;
  createdAt: Date;
  timezone: string;
  settings: unknown;
}

export function toSubscriptionRow(company: SubscriptionCompany, now: Date): SubscriptionRow {
  const plan = readCompanyPlan(company.settings);
  const { billing } = plan;
  const live = billing.source === "stripe" && billing.mode === "live" && !billing.endedAt;
  const ongoing = live && hasOngoingSubscription(billing);
  const trial = trialState(company, now);
  let state: SubscriptionStateKey;
  if (company.status === "SUSPENDED" || company.status === "INACTIVE") state = "SUSPENDED";
  else if (live && (billing.firstPaymentFailedAt || (ongoing && billing.paymentFailedAt))) state = "REFUSED";
  else if (ongoing && billing.paymentPendingAt) state = "PENDING";
  else if (ongoing) state = "SUBSCRIBED";
  else if (trial) state = trial.ended ? "TRIAL_ENDED" : "TRIAL";
  else if (billing.source === "stripe" && billing.endedAt) state = "ENDED";
  else if (billing.source === "stripe" && billing.stripeSubscriptionId) state = "TEST";
  else if (billing.source === "manual") state = "MANUAL";
  else state = "NONE";
  const chosen = billing.source !== "default";
  return {
    id: company.id,
    name: company.name,
    createdAt: company.createdAt.toISOString(),
    state,
    daysLeft: state === "TRIAL" ? trial!.daysLeft : null,
    tierLabel: chosen ? PLAN_TIER_INFO[plan.tier].label : null,
    optionCount: chosen ? PLAN_OPTION_KEYS.filter((key) => plan.options[key]).length : 0,
    monthlyEuros: ongoing ? planMonthlyTotal(plan.tier, plan.options) : null,
  };
}

const sum = (rows: readonly SubscriptionRow[]) => rows.reduce((total, row) => total + (row.monthlyEuros ?? 0), 0);

export function buildSubscriptionsDashboard(companies: readonly SubscriptionCompany[], now: Date): SubscriptionsDashboard {
  const today = parisDayKey(now);
  const series = Array.from({ length: ADMIN_HOME_DAYS }, (_, index) => ({ day: shiftDayKey(today, index - (ADMIN_HOME_DAYS - 1)), signups: 0 }));
  const byDay = new Map(series.map((entry) => [entry.day, entry]));
  for (const company of companies) {
    const entry = byDay.get(parisDayKey(company.createdAt));
    if (entry) entry.signups += 1;
  }
  const rows = companies
    .map((company) => toSubscriptionRow(company, now))
    .sort(
      (a, b) =>
        STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) ||
        (a.daysLeft ?? 0) - (b.daysLeft ?? 0) ||
        b.createdAt.localeCompare(a.createdAt)
    );
  const inState = (state: SubscriptionStateKey) => rows.filter((row) => row.state === state);
  const paid = inState("SUBSCRIBED");
  const refused = inState("REFUSED");
  const running = inState("TRIAL");
  return {
    generatedAt: now.toISOString(),
    signupsLast30Days: series.reduce((total, entry) => total + entry.signups, 0),
    trials: { running: running.length, endingWithin7Days: running.filter((row) => row.daysLeft! <= 7).length, endedWithoutPlan: inState("TRIAL_ENDED").length },
    activeSubscriptions: paid.length + refused.filter((row) => row.monthlyEuros !== null).length,
    monthlyEuros: sum(paid),
    refused: { count: refused.length, monthlyEuros: sum(refused) },
    series,
    rows,
  };
}

export interface SubscriptionsDatabase {
  company: { findMany: (args: Record<string, unknown>) => Promise<SubscriptionCompany[]> };
}

export async function getSubscriptionsDashboard(deps: { db?: SubscriptionsDatabase; now?: Date } = {}): Promise<SubscriptionsDashboard> {
  const db = deps.db ?? (prisma as unknown as SubscriptionsDatabase);
  const companies = await db.company.findMany({
    where: NOT_DEMO_COMPANY,
    select: { id: true, name: true, status: true, createdAt: true, timezone: true, settings: true },
  });
  return buildSubscriptionsDashboard(companies, deps.now ?? new Date());
}

export type SubscriptionsPage = SubscriptionsDashboard & { site: SiteActivity };

/** Page « Abonnements » : entreprises, puis visites du site et démos. */
export async function getSubscriptionsPage(): Promise<SubscriptionsPage> {
  const [subscriptions, site] = await Promise.all([getSubscriptionsDashboard(), getSiteActivity()]);
  return { ...subscriptions, site };
}
