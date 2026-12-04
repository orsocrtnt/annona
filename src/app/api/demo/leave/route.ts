import { after, NextResponse } from "next/server";
import { createClient } from "@/services/supabase/server";
import { prepareSpareDemoEnvironment, releaseDemoLease } from "@/domains/demo/demo-pool.service";
import { clearDemoLeaseCookie, readDemoLeaseCookie } from "@/lib/demo/demo-lease-cookie";

/**
 * DEMO-1 « Quitter la démo » ou déconnexion : session fermée, environnement rendu (remis à neuf avant le prêt
 * suivant), puis une réserve est préparée après la réponse si c'est rapide.
 */
export async function POST() {
  const token = await readDemoLeaseCookie();
  // Session effacée dans le navigateur seulement : la démo se ferme déjà par son cookie de prêt, inutile d'attendre le
  // service d'authentification (99 s le 4 décembre 2026, base `annona-dev` saturée).
  await (await createClient()).auth.signOut({ scope: "local" }).catch(() => undefined);
  await releaseDemoLease(token);
  await clearDemoLeaseCookie();
  if (token) after(() => prepareSpareDemoEnvironment().catch((error) => console.error("[demo] réserve non préparée", error)));
  return NextResponse.json({ ok: true });
}
