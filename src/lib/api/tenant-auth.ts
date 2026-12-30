import "server-only";
import { NextResponse } from "next/server";
import { requireAuth, requireMerchantRole } from "@/lib/api/auth-guard";
import type { PermissionSlug } from "@/lib/permissions/rbac";
import { optionDenial } from "@/lib/permissions/plan-access";
import type { ProductFamily, SystemRole } from "@prisma/client";
import type { UserWithRole } from "@/types";

/**
 * Gardes des API métier de l'entreprise (CAT-1, CMD-1). L'entreprise vient toujours de la session,
 * jamais de la requête (PLA-01) ; le commerçant d'un compte client vient de son utilisateur.
 */
export interface CompanyActor {
  user: UserWithRole;
  permissions: string[];
  companyId: string;
}

export interface MerchantActor extends CompanyActor {
  merchantId: string;
}

type Guarded<T> = { actor: T } | { error: NextResponse };

const json = (error: string, status: number) => NextResponse.json({ error, success: false }, { status });

/** STRIPE-1 (PLA-04) : une permission qui relève d'une option non incluse est refusée (403 `OPTION_NOT_INCLUDED`). */
function planGuard(user: UserWithRole, permission: PermissionSlug): { error: NextResponse } | null {
  const denial = optionDenial(user.company, permission);
  return denial ? { error: NextResponse.json(denial.body, { status: denial.status }) } : null;
}

/** Administrateur de l'entreprise (seul rôle qui gère le catalogue et les prix : ADM-02, ADM-03). */
export async function requireCompanyAdmin(permission: PermissionSlug): Promise<Guarded<CompanyActor>> {
  const auth = await requireAuth(permission);
  if ("error" in auth) return auth;
  const { user, permissions } = auth.context;
  if (user.role.systemRole !== "ADMIN") return { error: json("Accès refusé", 403) };
  if (!user.companyId) return { error: json("Entreprise non associée", 403) };
  const locked = planGuard(user, permission);
  if (locked) return locked;
  return { actor: { user, permissions, companyId: user.companyId } };
}

/**
 * Lot 1, demande 4 : lecture partagée par plusieurs fonctionnalités (ex. liste des produits pour une
 * correction de commande ou une promotion). Administrateur de l'entreprise ayant au moins une permission.
 */
export async function requireCompanyAdminAny(permissions: readonly PermissionSlug[]): Promise<Guarded<CompanyActor>> {
  const auth = await requireAuth();
  if ("error" in auth) return auth;
  const { user, permissions: granted } = auth.context;
  if (!permissions.some((permission) => granted.includes(permission))) return { error: json("Accès refusé", 403) };
  if (user.role.systemRole !== "ADMIN") return { error: json("Accès refusé", 403) };
  if (!user.companyId) return { error: json("Entreprise non associée", 403) };
  return { actor: { user, permissions: granted, companyId: user.companyId } };
}

/** Rôle précis de l'entreprise ayant la permission (ex. BAKER pour l'espace boulanger, BOU-1). */
export async function requireCompanyRole(roles: readonly SystemRole[], permission: PermissionSlug): Promise<Guarded<CompanyActor>> {
  const auth = await requireAuth(permission);
  if ("error" in auth) return auth;
  const { user, permissions } = auth.context;
  if (!roles.includes(user.role.systemRole)) return { error: json("Accès refusé", 403) };
  if (!user.companyId) return { error: json("Entreprise non associée", 403) };
  const locked = planGuard(user, permission);
  if (locked) return locked;
  return { actor: { user, permissions, companyId: user.companyId } };
}

/**
 * BOU-05, BOU-06 : écriture d'un espace de production (case « préparée », manquant), limitée à sa famille de produits.
 * La Production doit avoir `production:update`. L'Atelier écrit par son rôle : ce droit n'est pas dans ses permissions
 * en base (décision du 30 décembre 2026 : une colonne ajoutée, aucun droit changé).
 */
export async function requireProductionSpace(): Promise<Guarded<CompanyActor & { family: ProductFamily }>> {
  const guard = await requireCompanyRole(["BAKER", "PASTRY_CHEF"], "production:read");
  if ("error" in guard) return guard;
  const atelier = guard.actor.user.role.systemRole === "PASTRY_CHEF";
  if (!atelier && !guard.actor.permissions.includes("production:update")) return { error: json("Accès refusé", 403) };
  return { actor: { ...guard.actor, family: atelier ? "PASTRY" : "BREAD" } };
}

/** Utilisateur de l'entreprise ayant la permission (lecture partagée, ex. photo d'un produit). */
export async function requireCompanyMember(permission: PermissionSlug): Promise<Guarded<CompanyActor>> {
  const auth = await requireAuth(permission);
  if ("error" in auth) return auth;
  const { user, permissions } = auth.context;
  if (!user.companyId) return { error: json("Entreprise non associée", 403) };
  const locked = planGuard(user, permission);
  if (locked) return locked;
  return { actor: { user, permissions, companyId: user.companyId } };
}

/** Compte client (MERCHANT) rattaché à un commerçant de son entreprise. */
export async function requireMerchantActor(): Promise<Guarded<MerchantActor>> {
  const auth = await requireMerchantRole();
  if ("error" in auth) return auth;
  const { user, permissions } = auth.context;
  if (!user.companyId) return { error: json("Entreprise non associée", 403) };
  if (!user.merchantId) return { error: json("Compte client non rattaché à un client. Contactez votre fournisseur.", 403) };
  return { actor: { user, permissions, companyId: user.companyId, merchantId: user.merchantId } };
}
