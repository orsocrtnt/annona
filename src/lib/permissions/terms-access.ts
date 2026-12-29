/**
 * CGU-1 — qui accepte les CGU au nom d'une entreprise déjà inscrite, et où l'application le lui demande.
 * Le gérant (administrateur complet) seulement : ni mini admin, ni employé, ni client, ni entreprise de démonstration.
 *
 * Module sans dépendance serveur : lu par la coque du back-office et par la route.
 */
import { termsAccepted, type Terms } from "@/domains/legal/terms";
import { isDemoCompanyId } from "@/lib/demo/demo-constants";
import { miniAdminModules } from "@/lib/permissions/mini-admin";

export interface TermsSubject {
  settings?: unknown;
  role: { systemRole: string };
  company?: { id: string; settings?: unknown } | null;
}

export function acceptsTermsForCompany(user: TermsSubject): boolean {
  if (user.role.systemRole !== "ADMIN" || miniAdminModules(user) !== null || !user.company) return false;
  // `demo` : boulangerie fictive du seed (base de développement).
  const demo = isDemoCompanyId(user.company.id) || (user.company.settings as { demo?: unknown } | null | undefined)?.demo === true;
  return !demo;
}

/** Restent ouverts sans accepter : partir (abonnement, copie des données) et demander de l'aide. */
const OPEN_PATHS = ["/settings/subscription", "/support"];

/** L'écran d'acceptation remplace-t-il cette page ? */
export function termsRequiredOn(pathname: string, user: TermsSubject | null | undefined, terms?: Terms): boolean {
  if (!user || !acceptsTermsForCompany(user) || termsAccepted("cgu", user.company?.settings, terms)) return false;
  return !OPEN_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
