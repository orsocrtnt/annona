import { NextResponse } from "next/server";
import { runCompanyErasure } from "@/domains/data-lifecycle/company-erasure.service";
import { kickOperationJobs } from "@/domains/operations/operation-job.service";
import { reportOperationalIncident } from "@/lib/operations/incident-reporter";

/**
 * STRIPE-1 (ENF-04) : données des abonnements terminés et des essais sans offre. Prévient le gérant 30 puis 7 jours avant, puis supprime
 * trois mois après la fin. Coupé tant que `COMPANY_DATA_ERASURE` ne vaut pas `on` : le passage signale alors
 * seulement les entreprises arrivées à terme. Idempotent.
 *
 * Déclenchement : cron Vercel quotidien (vercel.json, 6 h 40 UTC, après la facturation). Pas de `?now=` ici :
 * une suppression ne se simule pas depuis une adresse.
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  try {
    const { run, jobIds } = await runCompanyErasure();
    kickOperationJobs(jobIds);
    const blocked = Object.values(run.blocked).reduce((sum, count) => sum + count, 0);
    if (run.failed || run.leftovers || blocked || (run.due && !run.enabled)) {
      // Compteurs seulement : aucun nom d'entreprise.
      await reportOperationalIncident({
        source: "cron.data-retention",
        fingerprint: run.failed || run.leftovers ? "data-erasure-failure" : "data-erasure-waiting",
        summary: run.failed || run.leftovers
          ? "Suppression des données d'une entreprise partie incomplète"
          : "Données d'une entreprise partie à supprimer, en attente d'une action",
        severity: run.failed || run.leftovers ? "error" : "warning",
        context: { enabled: String(run.enabled), due: run.due, erased: run.erased, failed: run.failed, leftovers: run.leftovers, ...run.blocked },
      });
    }
    return NextResponse.json({ data: run, success: run.failed === 0 }, { status: run.failed ? 503 : 200 });
  } catch {
    await reportOperationalIncident({
      source: "cron.data-retention",
      fingerprint: "data-erasure-crash",
      summary: "Passage de suppression des données interrompu",
      severity: "error",
    });
    return NextResponse.json({ error: "Erreur lors de la suppression des données" }, { status: 500 });
  }
}
