import { NextResponse } from "next/server";
import { createCompanyExportJsonWriter, visitCompanyExport } from "@/domains/data-lifecycle/company-export.service";
import { withApiHandler } from "@/lib/api/route-handler";
import { requireCompanyAdmin } from "@/lib/api/tenant-auth";
import { isDemoCompanyId } from "@/lib/demo/demo-constants";
import { reportOperationalIncident } from "@/lib/operations/incident-reporter";
import { miniAdminModules } from "@/lib/permissions/mini-admin";
import { isOverRequestLimit } from "@/lib/security/request-limit";
import { parisToday } from "@/lib/time/paris";
import { prisma } from "@/services/prisma/client";

export const maxDuration = 60;
const EXPORT_PAGE_SIZE = 500;

/**
 * STRIPE-1 (ENF-04) : copie de toutes les données de l'entreprise, pour son gérant, pendant l'abonnement comme en
 * lecture seule. Écrite au fil de la lecture : une coupure laisse un téléchargement en erreur, jamais un fichier
 * présenté comme complet.
 */
export async function GET(request: Request) {
  return withApiHandler(async () => {
    const guard = await requireCompanyAdmin("settings:read");
    if ("error" in guard) return guard.error;
    const { user, companyId } = guard.actor;
    // Un mini admin n'a que ses modules : la copie contient tout.
    if (miniAdminModules(user) !== null) return NextResponse.json({ error: "Accès refusé" }, { status: 403 });
    if (isDemoCompanyId(companyId)) return NextResponse.json({ error: "Pas de copie des données depuis une démo.", code: "DEMO_READ_ONLY" }, { status: 403 });
    if (await isOverRequestLimit("company-export", companyId, 3)) {
      return NextResponse.json({ error: "Trop de téléchargements. Réessayez dans 15 minutes." }, { status: 429 });
    }
    await prisma.auditLog.create({ data: { companyId, actorId: user.id, entityType: "Company", entityId: companyId, action: "DATA_EXPORTED" } });

    const stream = new TransformStream<Uint8Array, Uint8Array>();
    const output = stream.writable.getWriter();
    const encoder = new TextEncoder();
    const json = createCompanyExportJsonWriter((text) => output.write(encoder.encode(text)));
    void (async () => {
      try {
        const summary = await visitCompanyExport(companyId, json.visitor, { pageSize: EXPORT_PAGE_SIZE });
        if (!summary) throw new Error("EXPORT_COMPANY_NOT_FOUND");
        await json.finish(summary);
        await output.close();
      } catch (error) {
        await output.abort(error).catch(() => undefined);
        // Téléchargement annulé par le gérant : rien à signaler.
        if (request.signal.aborted) return;
        await reportOperationalIncident({
          source: "company.export",
          fingerprint: "company-export-interrupted",
          summary: "Copie des données d'une entreprise interrompue",
          severity: "warning",
        });
      }
    })();
    return new NextResponse(stream.readable, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="annona-donnees-${parisToday(new Date()).date}.json"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
