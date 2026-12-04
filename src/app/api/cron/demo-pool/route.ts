import { NextResponse } from "next/server";
import { maintainDemoPool } from "@/domains/demo/demo-pool.service";

/**
 * DEMO-1 (4 décembre 2026) : chaque nuit, les démos libres sont remises au jour par synchronisation, une à la fois,
 * pendant que personne ne s'en sert. Dans la journée, ouvrir une démo n'a plus qu'à avancer l'heure (quelques
 * centaines de lignes). Déclenchement : cron Vercel quotidien (vercel.json, 3 h 30 UTC). Même secret que les autres crons.
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }
  try {
    const done = await maintainDemoPool(new Date(), 40_000);
    return NextResponse.json({ success: true, data: { done } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[demo] entretien de la réserve impossible", error);
    return NextResponse.json({ success: false, error: "Entretien des démos impossible." }, { status: 503 });
  }
}
