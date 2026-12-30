import { NextResponse } from "next/server";
import { getShopStock } from "@/domains/shop/shop-stock.service";
import { requireRole, requireStaffRole } from "@/lib/api/auth-guard";
import { withApiHandler } from "@/lib/api/route-handler";

/** LOT2-SUITES (PLA-02, lot 2, demande 8) : stock des points de vente d'une entreprise, lecture du super-administrateur. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const auth = await requireStaffRole("dashboard:admin");
    if ("error" in auth) return auth.error;
    const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
    if (denied) return denied;
    const { id } = await context.params;
    const params = new URL(request.url).searchParams;
    const data = await getShopStock(id, { shopId: params.get("shopId") || null, date: params.get("date") || null });
    return NextResponse.json({ data, success: true }, { headers: { "Cache-Control": "no-store" } });
  });
}
