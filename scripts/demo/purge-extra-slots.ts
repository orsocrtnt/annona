/**
 * DEMO-1 (4 décembre 2026) — efface les environnements de démo au-delà de DEMO_MAX_SLOTS (places 7 à 20, restées de
 * l'époque où la réserve comptait 20 démos). Ils ne sont plus jamais prêtés, mais pèsent environ 26 000 lignes chacun
 * (dont 23 000 lignes de commande) : les trois quarts de la table `order_lines` de `annona-dev`, ce qui empêche la
 * base gratuite de garder en mémoire les démos utiles.
 *
 * Par petits lots (2 000 lignes par requête, chacune sa propre transaction) pour ne pas saturer le disque : le script
 * peut être arrêté et relancé, il reprend où il en était.
 *
 * Sans argument : inventaire seulement. Avec `--apply` : efface. Exemple :
 *   npx dotenv -e .env.local -- tsx scripts/demo/purge-extra-slots.ts --apply
 */
import { prisma } from "@/services/prisma/client";
import { demoPoolPrefix } from "@/domains/demo/demo-scenario";
import { DEMO_MAX_SLOTS } from "@/lib/demo/demo-constants";

const apply = process.argv.includes("--apply");
const BATCH = 2_000;
const PAUSE_MS = 300;

/** Tables lourdes d'abord, par lots ; le reste part avec l'entreprise (effacement en cascade, peu de lignes). */
const HEAVY_TABLES = ["order_lines", "stops", "orders", "shop_day_closes", "shop_stock_lots", "shop_prices", "merchant_prices"];

async function deleteInBatches(table: string, companyId: string) {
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

async function main() {
  const extra = await prisma.demoPoolEnvironment.findMany({
    where: { slot: { gt: DEMO_MAX_SLOTS } },
    select: { slot: true, companyId: true, state: true },
    orderBy: { slot: "asc" },
  });
  console.log(`${extra.length} environnement(s) au-delà de la place ${DEMO_MAX_SLOTS}${apply ? "" : " (inventaire seulement, --apply pour effacer)"}`);
  for (const env of extra) {
    if (!env.companyId.startsWith(demoPoolPrefix(env.slot))) throw new Error(`Entreprise inattendue pour la place ${env.slot} : ${env.companyId}`);
    const orders = await prisma.order.count({ where: { companyId: env.companyId } });
    if (!apply) {
      console.log(`place ${env.slot} (${env.state}) : ${orders} commandes`);
      continue;
    }
    const started = Date.now();
    const counts: string[] = [];
    for (const table of HEAVY_TABLES) counts.push(`${table} ${await deleteInBatches(table, env.companyId)}`);
    // Comptes de la démo : l'effacement de l'entreprise ne ferait que les détacher.
    const users = await prisma.user.deleteMany({ where: { id: { startsWith: demoPoolPrefix(env.slot) } } });
    await prisma.company.deleteMany({ where: { id: env.companyId } });
    await prisma.demoPoolEnvironment.delete({ where: { slot: env.slot } });
    console.log(`place ${env.slot} effacée en ${Math.round((Date.now() - started) / 1000)} s : ${counts.join(", ")}, comptes ${users.count}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
