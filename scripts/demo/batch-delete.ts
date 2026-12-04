/**
 * DEMO-1 — effacement par petits lots des lignes d'une démo (2 000 lignes par requête, chacune sa propre transaction),
 * pour ne pas saturer le disque de la base gratuite : effacer d'un coup une démo de l'ancienne taille (26 000 lignes)
 * dépassait 120 s quand la base manquait de crédit (4 décembre 2026).
 */
import { prisma } from "@/services/prisma/client";

const BATCH = 2_000;
const PAUSE_MS = 300;

/** Tables lourdes d'abord, par lots ; le reste part avec l'entreprise (effacement en cascade, peu de lignes). */
export const HEAVY_DEMO_TABLES = ["order_lines", "stops", "orders", "shop_day_closes", "shop_stock_lots", "shop_prices", "merchant_prices"];

export async function deleteInBatches(table: string, companyId: string) {
  let total = 0;
  for (;;) {
    const deleted = await prisma.$executeRawUnsafe(
      `DELETE FROM "${table}" WHERE ctid IN (SELECT ctid FROM "${table}" WHERE company_id = $1 LIMIT ${BATCH})`,
      companyId,
    );
    total += deleted;
    if (deleted < BATCH) return total;
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
}

/** Vide les tables lourdes d'une démo ; renvoie le décompte par table, pour le journal. */
export async function emptyHeavyDemoTables(companyId: string) {
  const counts: string[] = [];
  for (const table of HEAVY_DEMO_TABLES) counts.push(`${table} ${await deleteInBatches(table, companyId)}`);
  return counts.join(", ");
}
