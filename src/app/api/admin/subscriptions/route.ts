import { NextResponse } from "next/server";
import { getSubscriptionsPage } from "@/domains/admin/subscriptions.service";
import { requireRole, requireStaffRole } from "@/lib/api/auth-guard";

/** VITRINE-ADMIN (PLA-02, PLA-05) : inscriptions, essais, abonnements, revenus, visites du site et démos, super-administrateur. */
export async function GET() {
  const auth = await requireStaffRole("dashboard:admin");
  if ("error" in auth) return auth.error;
  const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
  if (denied) return denied;

  const data = await getSubscriptionsPage();
  return NextResponse.json({ data, success: true }, { headers: { "Cache-Control": "no-store" } });
}
