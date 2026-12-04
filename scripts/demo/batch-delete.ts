/**
 * DEMO-1 — effacement par petits lots des lignes d'une démo (2 000 lignes par requête, chacune sa propre transaction),
 * pour ne pas saturer le disque de la base gratuite : effacer d'un coup une démo de l'ancienne taille (26 000 lignes)
 * dépassait 120 s quand la base manquait de crédit (4 décembre 2026).
 */
import { prisma } from "@/services/prisma/client";
import { DEMO_SYNC_TABLES, extraModelsDeleteSql, modelInfo } from "@/domains/demo/demo-sync";

const BATCH = 2_000;
const PAUSE_MS = 300;

/** Tables lourdes d'abord, par lots ; le reste part avec l'entreprise (effacement en cascade, peu de lignes). */
export const HEAVY_DEMO_TABLES = ["order_lines", "stops", "orders", "shop_day_closes", "shop_stock_lots", "shop_prices", "merchant_prices"];

export async function deleteInBatches(table: string, companyId: string, column = "company_id") {
  let total = 0;
  for (;;) {
    const deleted = await prisma.$executeRawUnsafe(
      `DELETE FROM "${table}" WHERE ctid IN (SELECT ctid FROM "${table}" WHERE "${column}" = $1 LIMIT ${BATCH})`,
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

/**
 * Vide toute une démo, table par table et par lots, les enfants avant les parents (ordre inverse de l'écriture) : il
 * ne reste que l'entreprise et ses comptes. Le 4 décembre 2026, effacer l'entreprise d'un coup (effacement en cascade
 * dans une vingtaine de tables, une seule transaction) dépassait 120 s sur la base à court de crédit, même après les
 * tables lourdes. Renvoie le nombre de lignes effacées.
 */
export async function emptyDemoCompany(companyId: string) {
  await prisma.$queryRawUnsafe(extraModelsDeleteSql(), companyId);
  let total = 0;
  for (const { model } of [...DEMO_SYNC_TABLES].reverse()) {
    // Comptes gardés : l'écriture de la démo les retrouve par leur adresse (lien vers Supabase Auth) puis les remplace.
    if (model === "User") continue;
    const info = modelInfo(model);
    if (!info.fields.some((field) => field.name === "companyId")) continue;
    total += await deleteInBatches(info.table, companyId, info.columnOf("companyId"));
  }
  return total;
}
