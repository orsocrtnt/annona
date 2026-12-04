import { after, NextResponse } from "next/server";
import { createClient } from "@/services/supabase/server";
import { recycleDemoEnvironments, releaseDemoLease } from "@/domains/demo/demo-pool.service";
import { clearDemoLeaseCookie, readDemoLeaseCookie } from "@/lib/demo/demo-lease-cookie";

/** La remise à neuf continue après la réponse : une démo peut prendre jusqu'à 45 s sur la base gratuite. */
export const maxDuration = 60;

/**
 * DEMO-1 « Quitter la démo » ou déconnexion : session fermée, environnement rendu puis, comme sur TutelLiv, remis à
 * neuf aussitôt après la réponse (le visiteur suivant n'attend que la remise à l'heure).
 */
export async function POST() {
  const token = await readDemoLeaseCookie();
  // Session effacée dans le navigateur seulement : la démo se ferme déjà par son cookie de prêt, inutile d'attendre le
  // service d'authentification (99 s le 4 décembre 2026, base `annona-dev` saturée).
  await (await createClient()).auth.signOut({ scope: "local" }).catch(() => undefined);
  const slot = await releaseDemoLease(token);
  await clearDemoLeaseCookie();
  if (slot !== null) after(() => recycleDemoEnvironments([slot]).catch((error) => console.error("[demo] démo non remise à neuf", error)));
  return NextResponse.json({ ok: true });
}
