import { NextResponse } from "next/server";
import { restartLeasedDemo } from "@/domains/demo/demo-pool.service";
import { readDemoLeaseCookie } from "@/lib/demo/demo-lease-cookie";
import { isOverRequestLimit } from "@/lib/security/request-limit";
import { requestSourceFromHeaders } from "@/lib/security/request-source";

/** Remise à neuf de la démo : jusqu'à 45 s sur la base gratuite. */
export const maxDuration = 60;

/** Une remise à neuf relit et réécrit toute la démo : 3 par connexion et par quart d'heure. */
const DEMO_RESTART_LIMIT = 3;

/**
 * DEMO-1 « Recommencer la démo » : le visiteur remet sa démo à neuf (ce qu'il a ajouté ou changé est effacé) et la
 * garde. 410 quand le prêt n'existe plus.
 */
export async function POST(request: Request) {
  try {
    if (await isOverRequestLimit("demo-restart", requestSourceFromHeaders(request.headers), DEMO_RESTART_LIMIT)) {
      return NextResponse.json({ error: "Démo déjà remise à neuf plusieurs fois. Réessayez dans un quart d'heure." }, { status: 429 });
    }
    const restarted = await restartLeasedDemo(await readDemoLeaseCookie());
    if (!restarted) return NextResponse.json({ error: "Cette démo est terminée.", redirectTo: "/demo" }, { status: 410 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[demo] démo non remise à neuf", error);
    return NextResponse.json({ error: "La démo n'a pas pu être remise à neuf. Réessayez dans un instant." }, { status: 500 });
  }
}
