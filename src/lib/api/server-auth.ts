import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { createClient } from "@/services/supabase/server";
import { extractPermissionSlugs, getUserByAuthId } from "@/domains/user/user.service";
import { syncUserFromSupabase, UserNotProvisionedError } from "@/domains/auth/auth.service";
import { hasPermission } from "@/lib/permissions/rbac";
import type { PermissionSlug } from "@/lib/permissions/rbac";
import type { SystemRole } from "@prisma/client";
import type { UserWithRole } from "@/types";
import { isAccountActive, AccountUnavailableError } from "@/lib/auth/account-access";
import { ANNONA_AUTH_ID_HEADER, ANNONA_REQUEST_HEADER } from "@/lib/auth/auth-headers";
import { parseRequestLine, trialWriteDenial, type TrialDenial } from "@/lib/permissions/trial-access";
import { DEMO_LEASE_COOKIE, isDemoCompanyId } from "@/lib/demo/demo-constants";
import { hasActiveDemoLease } from "@/domains/demo/demo-pool.service";

export interface ServerAuthContext {
  authId: string;
  user: UserWithRole;
  permissions: string[];
  /** STRIPE-1 (PLA-05) : essai ou abonnement terminé, cette requête écrit : refusée par `requireAuth`. */
  trialDenial?: TrialDenial | null;
}

/** Lecture seule d'un essai ou d'un abonnement terminé, sur l'entreprise relue en base et la requête décrite par le middleware. */
function withTrialDenial(auth: ServerAuthContext | null, requestLine: string | null): ServerAuthContext | null {
  if (!auth) return null;
  const subject = { role: auth.user.role.systemRole, company: auth.user.company };
  return { ...auth, trialDenial: trialWriteDenial(parseRequestLine(requestLine), subject) };
}

async function resolveUserFromAuthId(
  authId: string,
  demoLeaseToken: string | undefined,
  email?: string
): Promise<ServerAuthContext | null> {
  // Aucun cache inter-requêtes : une modification validée en base est relue
  // dès la prochaine requête, indépendamment de l'instance qui la reçoit.
  let user = await getUserByAuthId(authId);
  if (!user && email) {
    try {
      user = await syncUserFromSupabase({ authId, email });
    } catch (error) {
      if (error instanceof UserNotProvisionedError || error instanceof AccountUnavailableError) return null;
      throw error;
    }
  }
  if (!user || !isAccountActive(user)) return null;
  // DEMO-1 : un compte de démo ne s'ouvre qu'avec le cookie de prêt de son environnement (une démo par visiteur).
  if (isDemoCompanyId(user.companyId) && !(await hasActiveDemoLease(user.companyId, demoLeaseToken))) return null;

  return {
    authId,
    user,
    permissions: extractPermissionSlugs(user),
  };
}

/**
 * Contexte relu en base pour un authId déjà vérifié (JWT validé par le middleware) :
 * compte et entreprise actifs, rôle et permissions. Ne lit jamais
 * l'en-tête interne : le middleware l'appelle avec l'authId qu'il vient de valider.
 */
export async function resolveServerAuthForAuthId(
  authId: string,
  demoLeaseToken?: string
): Promise<ServerAuthContext | null> {
  return resolveUserFromAuthId(authId, demoLeaseToken);
}

/**
 * Charge le contexte auth une fois par requête.
 * Si le middleware a déjà validé l'utilisateur (header), on saute getUser().
 */
const loadAuthContext = cache(async (): Promise<ServerAuthContext | null> => {
  const headerList = await headers();
  const authIdFromMiddleware = headerList.get(ANNONA_AUTH_ID_HEADER);
  const requestLine = headerList.get(ANNONA_REQUEST_HEADER);
  const demoLeaseToken = (await cookies()).get(DEMO_LEASE_COOKIE)?.value;

  if (authIdFromMiddleware) {
    return withTrialDenial(await resolveUserFromAuthId(authIdFromMiddleware, demoLeaseToken), requestLine);
  }

  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();

  if (!authUser || !authUser.email_confirmed_at) return null;

  return withTrialDenial(
    await resolveUserFromAuthId(authUser.id, demoLeaseToken, authUser.email ?? undefined),
    requestLine
  );
});

export async function getServerAuth(
  permissions?: PermissionSlug | PermissionSlug[]
): Promise<ServerAuthContext | null> {
  const auth = await loadAuthContext();
  if (!auth) return null;

  if (permissions && !hasPermission(auth.permissions, permissions)) {
    return null;
  }

  return auth;
}

export async function requireServerRole(role: SystemRole): Promise<ServerAuthContext | null> {
  const auth = await getServerAuth();
  if (!auth || auth.user.role.systemRole !== role) return null;
  return auth;
}
