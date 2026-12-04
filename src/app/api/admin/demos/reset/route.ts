import { after, NextResponse } from "next/server";
import { requireRole, requireStaffRole } from "@/lib/api/auth-guard";
import { recycleDemoEnvironments, releaseAllDemoLeases, releaseDemoSlot } from "@/domains/demo/demo-pool.service";
import { DEMO_MAX_SLOTS } from "@/lib/demo/demo-constants";

/** Les remises à neuf continuent après la réponse. */
export const maxDuration = 60;

const noStore = { "Cache-Control": "no-store" };

/**
 * DEMO-1, super admin, comme TutelLiv :
 * - `{ slot }` « Remettre à neuf » : la démo est rendue (son visiteur éventuel déconnecté) puis remise à neuf ;
 * - sans corps « Tout déconnecter » : tous les visiteurs sortent, les démos déjà utilisées sont remises à neuf.
 * Les remises à neuf se font après la réponse, l'une après l'autre (base gratuite) ; celles qui n'ont pas le temps
 * de passer le sont au prochain prêt ou par le cron de la nuit.
 */
export async function POST(request: Request) {
  const auth = await requireStaffRole("dashboard:admin");
  if ("error" in auth) return auth.error;
  const denied = requireRole(auth.context, ["SUPER_ADMIN"]);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as { slot?: unknown } | null;
  if (body?.slot !== undefined) {
    const slot = body.slot;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > DEMO_MAX_SLOTS) {
      return NextResponse.json({ error: "Démo inconnue." }, { status: 400, headers: noStore });
    }
    const released = await releaseDemoSlot(slot);
    if (!released) {
      return NextResponse.json({ error: "Cette démo est en préparation, ou n'a jamais été ouverte." }, { status: 409, headers: noStore });
    }
    after(() => recycleDemoEnvironments([slot]).catch((error) => console.error("[demo] démo non remise à neuf", error)));
    return NextResponse.json(
      { data: { disconnected: released.disconnected ? 1 : 0, queued: 1 }, success: true },
      { status: 202, headers: noStore },
    );
  }

  const { disconnected, slots } = await releaseAllDemoLeases();
  if (slots.length > 0) {
    after(() => recycleDemoEnvironments(slots, new Date(), 40_000).catch((error) => console.error("[demo] démos non remises à neuf", error)));
  }
  return NextResponse.json({ data: { disconnected, queued: slots.length }, success: true }, { headers: noStore });
}
