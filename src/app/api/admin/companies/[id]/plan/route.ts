import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole, requireStaffRole } from "@/lib/api/auth-guard";
import { getCompanyPlan, saveCompanyPlan } from "@/domains/company/company-plan.service";
import { PLAN_OPTION_KEYS, PLAN_TIERS, type PlanOptionKey } from "@/domains/company/plan";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";

const noStore = { "Cache-Control": "no-store" };

const planUpdateSchema = z
  .object({
    tier: z.enum(PLAN_TIERS).optional(),
    options: z.object(Object.fromEntries(PLAN_OPTION_KEYS.map((key) => [key, z.boolean().optional()])) as Record<PlanOptionKey, z.ZodOptional<z.ZodBoolean>>).strict().optional(),
  })
  .strict();

/** STRIPE-1 (PLA-02, PLA-04) : palier et options d'une entreprise, lus par le super-administrateur. */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const auth = await requireStaffRole("dashboard:admin");
    if ("error" in auth) return auth.error;
    const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
    if (denied) return denied;
    const { id } = await context.params;
    return NextResponse.json({ data: await getCompanyPlan(id), success: true }, { headers: noStore });
  });
}

/** Ouverture ou fermeture d'une option à la main (geste commercial, client sur devis, essai). */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return withApiHandler(async () => {
    const auth = await requireStaffRole("dashboard:admin");
    if ("error" in auth) return auth.error;
    const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
    if (denied) return denied;
    const { id } = await context.params;
    const input = planUpdateSchema.parse(await readJsonBody(request));
    const data = await saveCompanyPlan(id, input, { userId: auth.context.user.id, source: "manual" });
    return NextResponse.json({ data, success: true }, { headers: noStore });
  });
}
