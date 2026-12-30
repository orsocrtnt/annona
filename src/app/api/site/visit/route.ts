import { after } from "next/server";
import { z } from "zod";
import { countSiteEvent, isRobot } from "@/domains/admin/site-counters.service";
import { SITE_PAGES } from "@/lib/site-pages";

const bodySchema = z.object({ page: z.enum(SITE_PAGES) }).strict();

/** VITRINE-ADMIN : ajoute une vue au compteur du jour. Public ; rien n'est lu ni gardé sur le visiteur. */
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  if (!isRobot(request.headers.get("user-agent"))) {
    after(() => countSiteEvent({ kind: "visit", key: parsed.data.page }));
  }
  return new Response(null, { status: 204 });
}
