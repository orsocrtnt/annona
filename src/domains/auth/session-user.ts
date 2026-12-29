/**
 * SESSION-1 (ENF-04) — l'utilisateur connecté tel que le navigateur le reçoit.
 *
 * Seul endroit qui construit cette vue : connexion, session, synchronisation, inscription Google et profil. Liste
 * blanche : chaque champ est recopié un par un, donc un champ ajouté au modèle ou à `Company.settings` n'est pas
 * envoyé tant qu'il n'est pas écrit ici. Les gardes du serveur gardent l'utilisateur complet (`UserWithRole`).
 *
 * La forme (`company.settings.plan`, `spaceNames`, `termsAccepted`) reste celle de l'ancienne réponse : un onglet
 * resté ouvert et la copie hors réseau du livreur (`public/sw.js`) la lisent encore.
 */
import type { CompanyStatus, SystemRole } from "@prisma/client";
import { allOptions, readCompanyPlan, type PlanBilling, type PlanOptions, type PlanTier } from "@/domains/company/plan";
import { readOnlyState } from "@/domains/company/read-only";
import type { TermsDocument } from "@/domains/legal/terms";
import { readSpaceNames, type SpaceNames } from "@/lib/company/space-names";
import { miniAdminModules, type MiniAdminModuleId } from "@/lib/permissions/mini-admin";

/** Ce que la vue lit de l'utilisateur complet (`UserWithRole` ou ligne Prisma avec rôle et entreprise). */
export interface SessionUserSource {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  avatarUrl?: string | null;
  companyId?: string | null;
  settings?: unknown;
  role: { systemRole: SystemRole };
  company?: { id: string; name: string; status: CompanyStatus; createdAt: Date; timezone: string; settings?: unknown } | null;
}

/** Offre lue par les écrans : ni identifiant Stripe, ni statut de paiement, ni journal du webhook. */
export interface SessionPlan {
  tier: PlanTier;
  options: PlanOptions;
  /** Ce qu'il faut au bandeau de lecture seule. */
  billing?: Pick<PlanBilling, "source" | "endedAt">;
}

export interface SessionCompanySettings {
  plan?: SessionPlan;
  spaceNames?: SpaceNames;
  /** Gérant seulement : boulangerie fictive, à qui les CGU ne sont pas demandées. */
  demo?: true;
  /** Gérant seulement : document et version, sans la date ni le compte (la preuve reste sur le serveur). */
  termsAccepted?: Array<{ document: TermsDocument; version: string }>;
}

export interface SessionCompany {
  id: string;
  name: string;
  /** Client seulement : commandes en ligne fermées, sans dire pourquoi (l'abonnement du fournisseur ne le regarde pas). */
  ordersClosed?: boolean;
  status?: CompanyStatus;
  /** Date ISO : début de l'essai. */
  createdAt?: string;
  timezone?: string;
  settings?: SessionCompanySettings;
}

export interface SessionUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  avatarUrl: string | null;
  companyId: string | null;
  role: { systemRole: SystemRole };
  /** Mini admin seulement : ses fonctionnalités. */
  settings?: { miniAdmin: { modules: MiniAdminModuleId[] } };
  company: SessionCompany | null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function acceptedVersions(settings: unknown): Array<{ document: TermsDocument; version: string }> {
  const list = record(settings).termsAccepted;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const { document, version } = record(entry);
    return (document === "cgu" || document === "cgv") && typeof version === "string" ? [{ document, version }] : [];
  });
}

/** Back-office : palier, options, noms des espaces et de quoi afficher le bandeau d'essai ou de lecture seule. */
function staffCompany(company: NonNullable<SessionUserSource["company"]>): SessionCompany & { settings: SessionCompanySettings } {
  const { tier, options, billing } = readCompanyPlan(company.settings);
  return {
    id: company.id,
    name: company.name,
    status: company.status,
    createdAt: company.createdAt.toISOString(),
    timezone: company.timezone,
    settings: {
      plan: {
        tier,
        options: {
          autoRounds: options.autoRounds,
          liveTracking: options.liveTracking,
          customerNotices: options.customerNotices,
          einvoicing: options.einvoicing,
          paymentReminders: options.paymentReminders,
          shops: options.shops,
        },
        billing: { source: billing.source, endedAt: billing.endedAt ?? null },
      },
      spaceNames: readSpaceNames(company.settings),
    },
  };
}

function sessionCompany(company: NonNullable<SessionUserSource["company"]>, role: SystemRole, isManager: boolean, now: Date): SessionCompany {
  switch (role) {
    case "MERCHANT":
      return { id: company.id, name: company.name, ordersClosed: readOnlyState(company, now) !== null };
    case "DRIVER":
      // Seul le suivi en direct est vrai de l'offre ; le palier et les autres options sont des valeurs fixes, sans
      // information. Une offre incomplète serait jugée illisible par `readCompanyPlan`, qui ouvrirait alors tout (GPS compris).
      return {
        id: company.id,
        name: company.name,
        settings: { plan: { tier: "start", options: { ...allOptions(false), liveTracking: readCompanyPlan(company.settings).options.liveTracking } } },
      };
    case "BAKER":
    case "PASTRY_CHEF":
    case "SELLER":
      return staffCompany(company);
    case "ADMIN": {
      const view = staffCompany(company);
      if (!isManager) return view;
      return {
        ...view,
        settings: {
          ...view.settings,
          ...(record(company.settings).demo === true ? { demo: true as const } : {}),
          termsAccepted: acceptedVersions(company.settings),
        },
      };
    }
    // Super-administrateur (sans entreprise) ou rôle ajouté plus tard : le strict minimum.
    default:
      return { id: company.id, name: company.name };
  }
}

export function toSessionUser(user: SessionUserSource, now: Date = new Date()): SessionUser {
  const role = user.role.systemRole;
  const modules = miniAdminModules(user);
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone ?? null,
    avatarUrl: user.avatarUrl ?? null,
    companyId: user.companyId ?? null,
    role: { systemRole: role },
    ...(modules ? { settings: { miniAdmin: { modules } } } : {}),
    company: user.company ? sessionCompany(user.company, role, modules === null, now) : null,
  };
}
