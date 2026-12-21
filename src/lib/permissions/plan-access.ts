/**
 * STRIPE-1 (PLA-04, PLA-05) — quelles permissions et quelles pages dépendent d'une option payante.
 *
 * Une seule table, lue par les gardes serveur (`tenant-auth.ts` : 403 `OPTION_NOT_INCLUDED`) et par le
 * navigateur (menu marqué « Option », page remplacée par « Option non incluse »). Les permissions listées ici
 * ne servent qu'aux routes de leur option (vérifié par `tests/stripe1-plan-options.test.ts`).
 *
 * Module sans dépendance serveur.
 */
import { hasOption, optionNotIncludedMessage, OPTION_NOT_INCLUDED_CODE, type PlanOptionKey, type PlanSubject } from "@/domains/company/plan";
import type { PermissionSlug } from "@/lib/permissions/rbac";

/** Permission d'une route métier → option qui doit être incluse. */
export const PERMISSION_OPTIONS: Partial<Record<PermissionSlug, PlanOptionKey>> = {
  "shops:read": "shops",
  "shops:manage": "shops",
  "shipments:manage": "shops",
  "dashboard:shop": "shops",
  "tracking:read": "liveTracking",
};

/** Pages entières qui dépendent d'une option (préfixes, comparés segment par segment). */
export const PAGE_OPTIONS: ReadonlyArray<{ prefix: string; option: PlanOptionKey }> = [
  { prefix: "/dashboard/tracking", option: "liveTracking" },
  { prefix: "/dashboard/shops", option: "shops" },
  { prefix: "/dashboard/stock", option: "shops" },
  { prefix: "/bakery/shipments", option: "shops" },
  { prefix: "/bakery/stock", option: "shops" },
  { prefix: "/pastry/shipments", option: "shops" },
  { prefix: "/pastry/stock", option: "shops" },
  { prefix: "/shop", option: "shops" },
];

export function optionForPermission(permission: PermissionSlug | readonly PermissionSlug[]): PlanOptionKey | null {
  const list = (Array.isArray(permission) ? permission : [permission]) as readonly PermissionSlug[];
  for (const slug of list) {
    const option = PERMISSION_OPTIONS[slug];
    if (option) return option;
  }
  return null;
}

export function optionForPage(pathname: string): PlanOptionKey | null {
  const path = pathname.split(/[?#]/)[0] ?? "";
  const match = PAGE_OPTIONS.find(({ prefix }) => path === prefix || path.startsWith(`${prefix}/`));
  return match?.option ?? null;
}

/** Option manquante pour cette page, ou `null` si la page est incluse dans l'offre. */
export function pageLockedOption(pathname: string, company: PlanSubject | null | undefined): PlanOptionKey | null {
  const option = optionForPage(pathname);
  return option && !hasOption(company, option) ? option : null;
}

export interface OptionDenial {
  status: 403;
  body: { error: string; success: false; code: typeof OPTION_NOT_INCLUDED_CODE; details: { option: PlanOptionKey } };
}

/** Refus d'une garde serveur quand la permission demandée relève d'une option non incluse ; sinon `null`. */
export function optionDenial(
  company: PlanSubject | null | undefined,
  permission: PermissionSlug | readonly PermissionSlug[]
): OptionDenial | null {
  const option = optionForPermission(permission);
  if (!option || hasOption(company, option)) return null;
  return {
    status: 403,
    body: { error: optionNotIncludedMessage(option), success: false, code: OPTION_NOT_INCLUDED_CODE, details: { option } },
  };
}
