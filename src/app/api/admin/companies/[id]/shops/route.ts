import { NextResponse } from "next/server";
import { createCompanyShop, getCompanyShops } from "@/domains/admin/company-shops.service";
import { requireRole, requireStaffRole } from "@/lib/api/auth-guard";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { createShopSchema } from "@/lib/validations/shop";

const noStore = { "Cache-Control": "no-store" };

/** LOT2-SUITES (PLA-02) : points de vente et tournées d'une entreprise, super-administrateur. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const auth = await requireStaffRole("dashboard:admin");
    if ("error" in auth) return auth.error;
    const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
    if (denied) return denied;
    const { id } = await context.params;
    return NextResponse.json({ data: await getCompanyShops(id), success: true }, { headers: noStore });
  });
}

/** LOT2-SUITES (lot 2, tableau des droits) : le super-administrateur crée un point de vente dans l'entreprise. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const auth = await requireStaffRole("dashboard:admin");
    if ("error" in auth) return auth.error;
    const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
    if (denied) return denied;
    const { id } = await context.params;
    const input = createShopSchema.parse(await readJsonBody(request));
    const data = await createCompanyShop({ companyId: id, userId: auth.context.user.id }, input);
    return NextResponse.json({ data, success: true }, { status: 201, headers: noStore });
  });
}
