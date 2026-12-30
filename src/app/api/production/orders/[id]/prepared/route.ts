import { NextResponse } from "next/server";
import { setOrderPrepared } from "@/domains/production/production.service";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { requireProductionSpace } from "@/lib/api/tenant-auth";
import { preparedSchema } from "@/lib/validations/order";

/** BOU-05 : chaque espace (Production, Atelier) coche ou décoche « préparée » pour ses produits. Le rôle fait foi. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const guard = await requireProductionSpace();
    if ("error" in guard) return guard.error;
    const { id } = await params;
    const { prepared } = preparedSchema.parse(await readJsonBody(request));
    const data = await setOrderPrepared({ companyId: guard.actor.companyId, userId: guard.actor.user.id }, id, prepared, undefined, undefined, guard.actor.family);
    return NextResponse.json({ data, success: true });
  });
}
