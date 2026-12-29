import { NextResponse } from "next/server";
import { z } from "zod";
import { acceptedTermsField } from "@/domains/legal/terms";
import { acceptCompanyTerms } from "@/domains/legal/terms-acceptance.service";
import { readJsonBody, withApiHandler } from "@/lib/api/route-handler";
import { requireCompanyAdmin } from "@/lib/api/tenant-auth";
import { zodIssueMessage } from "@/lib/config-messages";
import { prisma } from "@/services/prisma/client";

const bodySchema = z.object({ version: z.string().max(20), acceptTerms: acceptedTermsField("cgu") }).strict();

/** CGU-1 : le gérant d'une entreprise déjà inscrite accepte les CGU en vigueur. */
export async function POST(request: Request) {
  return withApiHandler(async () => {
    const guard = await requireCompanyAdmin("settings:update");
    if ("error" in guard) return guard.error;
    const parsed = bodySchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return NextResponse.json({ error: zodIssueMessage(parsed.error, "Données invalides."), success: false }, { status: 400 });
    }
    const { user, companyId } = guard.actor;
    await acceptCompanyTerms(prisma, { ...user, companyId }, parsed.data.version);
    return NextResponse.json({ success: true });
  });
}
