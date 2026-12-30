import { NextResponse } from "next/server";
import { reportShortage } from "@/domains/production/production.service";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { requireProductionSpace } from "@/lib/api/tenant-auth";
import { shortageSchema } from "@/lib/validations/order";

/** BOU-06 : manquant ou quantité réduite sur une ligne (quantité livrée), journalisé (RG-06, RG-10). Chaque espace pour ses produits. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const guard = await requireProductionSpace();
    if ("error" in guard) return guard.error;
    const { id } = await params;
    const { quantityDelivered } = shortageSchema.parse(await readJsonBody(request));
    const data = await reportShortage({ companyId: guard.actor.companyId, userId: guard.actor.user.id }, id, quantityDelivered, undefined, undefined, guard.actor.family);
    return NextResponse.json({ data, success: true });
  });
}
