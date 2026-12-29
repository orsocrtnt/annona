import { zodIssueMessage } from "@/lib/config-messages";
import { OrderAccessError } from "@/domains/order/order-access";
import { NextResponse } from "next/server";
import { requireDriverRole } from "@/lib/api/auth-guard";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { upsertDriverLocation } from "@/domains/driver/driver-location.service";
import { updateDriverLocationSchema } from "@/lib/validations/driver-location";
import { assertOption } from "@/domains/company/plan";

export async function POST(request: Request) {
  return withApiHandler(async () => {
    const auth = await requireDriverRole();
    if ("error" in auth) return auth.error;
    // STRIPE-1 : sans l'option « Suivi en direct », aucune position n'est enregistrée (403 OPTION_NOT_INCLUDED).
    assertOption(auth.context.user.company, "liveTracking");

    const body = await readJsonBody(request);
    const parsed = updateDriverLocationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: zodIssueMessage(parsed.error, "Données invalides") },
        { status: 400 }
      );
    }

    let location;
    try { location = await upsertDriverLocation(auth.context.user.id, auth.context.user.companyId ?? "", parsed.data); }
    catch (error) { if (error instanceof OrderAccessError) return NextResponse.json({ error: error.message }, { status: error.status }); throw error; }
    return NextResponse.json({
      data: { updatedAt: location.updatedAt.toISOString() },
      success: true,
    });
  });
}
