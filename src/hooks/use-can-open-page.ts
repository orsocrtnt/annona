"use client";

import { useAuthStore } from "@/stores/auth.store";
import { canOpenPage } from "@/lib/permissions/page-access";
import { miniAdminModules } from "@/lib/permissions/mini-admin";
import { pageLockedOption } from "@/lib/permissions/plan-access";

/**
 * Masque un lien que la garde serveur (AUTH-ROLE) refuserait : même table, données de session. STRIPE-1 : une
 * page dont l'option n'est pas incluse compte comme fermée (ses données ne sont pas lues ; le menu la garde
 * marquée « Option »).
 */
export function useCanOpenPage(href: string): boolean {
  const user = useAuthStore((state) => state.user);
  const permissions = useAuthStore((state) => state.permissions);
  if (!user) return false;
  if (pageLockedOption(href, user.company)) return false;
  return canOpenPage(href, { role: user.role.systemRole, permissions, modules: miniAdminModules(user) });
}
