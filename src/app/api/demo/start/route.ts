import { after, NextResponse } from "next/server";
import { countSiteEvent } from "@/domains/admin/site-counters.service";
import {
  DemoPoolFullError,
  findDemoLease,
  leaseDemoEnvironment,
  prepareSpareDemoEnvironment,
  refreshOutdatedDemoLease,
} from "@/domains/demo/demo-pool.service";
import { readDemoLeaseCookie, writeDemoLeaseCookie } from "@/lib/demo/demo-lease-cookie";
import { isOverRequestLimit } from "@/lib/security/request-limit";
import { requestSourceFromHeaders } from "@/lib/security/request-source";

/** AUDIT-MVP (S2) : nouveaux environnements prêtés par adresse IP sur 15 minutes (la réserve compte 6 à 20 places). */
const DEMO_START_LIMIT = 4;

/** Reconstruire une journée prend quelques secondes. */
export const maxDuration = 60;

/**
 * DEMO-1 : prête un environnement de démo au visiteur (ou garde le sien s'il est encore valable),
 * reconstruit à l'heure du moment. Ouvert à tous, sans identifiants.
 */
export async function POST(request: Request) {
  try {
    const current = await findDemoLease(await readDemoLeaseCookie());
    if (current) {
      await refreshOutdatedDemoLease(current);
      return NextResponse.json({ ok: true, reused: true, expiresAt: current.leaseExpiresAt });
    }
    if (await isOverRequestLimit("demo-start", requestSourceFromHeaders(request.headers), DEMO_START_LIMIT)) {
      return NextResponse.json({ error: "Trop de démos ouvertes depuis cette connexion. Réessayez dans un quart d'heure." }, { status: 429 });
    }
    const lease = await leaseDemoEnvironment();
    await writeDemoLeaseCookie(lease.token);
    after(() => countSiteEvent({ kind: "demo", key: "start" }));
    // Réserve pour le visiteur suivant, après la réponse (il n'attendra pas la reconstruction).
    after(() => prepareSpareDemoEnvironment().catch((error) => console.error("[demo] réserve non préparée", error)));
    return NextResponse.json({ ok: true, reused: false, expiresAt: lease.expiresAt });
  } catch (error) {
    if (error instanceof DemoPoolFullError) {
      return NextResponse.json({ error: "Toutes les démos sont prises pour le moment. Réessayez dans quelques minutes." }, { status: 503 });
    }
    console.error("[demo] préparation impossible", error);
    return NextResponse.json({ error: "La démo n'a pas pu être préparée. Réessayez dans un instant." }, { status: 500 });
  }
}
