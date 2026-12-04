import { NextResponse } from "next/server";
import { touchDemoLease } from "@/domains/demo/demo-pool.service";
import { readDemoLeaseCookie } from "@/lib/demo/demo-lease-cookie";

/**
 * DEMO-1, comme TutelLiv : signe de vie d'une démo ouverte et visible (chaque minute). 410 quand le prêt n'existe plus
 * (rendu, expiré, ou repris par un autre visiteur après 30 min sans signe de vie) : l'onglet repart vers /demo.
 */
export async function POST() {
  try {
    if (await touchDemoLease(await readDemoLeaseCookie())) return new NextResponse(null, { status: 204 });
    return NextResponse.json({ expired: true, redirectTo: "/demo" }, { status: 410 });
  } catch (error) {
    // Base indisponible : ne jamais renvoyer un visiteur pour une panne passagère.
    console.error("[demo] signe de vie non noté", error);
    return new NextResponse(null, { status: 204 });
  }
}
