/**
 * DEMO-1 (4 décembre 2026) — réécrit les démos de la réserve (places 1 à DEMO_MAX_SLOTS) au format et au volume
 * actuels : toutes les anciennes lignes effacées par petits lots, table par table (`batch-delete.ts`), puis démo du jour écrite en une fois
 * (environ 5 000 lignes depuis l'allègement du 4 décembre) et rangée prête. À lancer après un changement du scénario
 * qui grossit beaucoup la différence avec les démos en place (volumes, structure), base au repos de préférence.
 *
 * Une démo prêtée à un visiteur dont le prêt court encore est sautée : relancer le script plus tard pour elle (il
 * peut être arrêté et relancé). Une démo absente de la réserve est créée.
 *
 * Sans argument : ce qui serait fait. Avec `--apply` : réécrit. `--slots=2,3` pour certaines places seulement.
 *   npx dotenv -e .env.local -- tsx scripts/demo/rebuild-pool.ts --apply
 */
import { prisma } from "@/services/prisma/client";
import { provisionDemoEnvironment } from "@/domains/demo/demo-provision.service";
import { demoCompanyIdForSlot } from "@/domains/demo/demo-pool.service";
import { DEMO_MAX_SLOTS } from "@/lib/demo/demo-constants";
import { emptyDemoCompany } from "./batch-delete";

const apply = process.argv.includes("--apply");
const slotsArg = process.argv.find((arg) => arg.startsWith("--slots="));
const slots = slotsArg
  ? slotsArg.slice("--slots=".length).split(",").map(Number)
  : Array.from({ length: DEMO_MAX_SLOTS }, (_, index) => index + 1);

/** Prend la place pour la réécriture, sauf prêt en cours ; crée la place si elle manque. */
async function claim(slot: number, now: Date): Promise<boolean> {
  const taken = await prisma.demoPoolEnvironment.updateMany({
    where: { slot, NOT: { state: "LEASED", leaseExpiresAt: { gt: now } } },
    data: { state: "PREPARING", preparedAt: null, leaseKeyHash: null, leasedAt: null, leaseExpiresAt: null, lastError: null },
  });
  if (taken.count === 1) return true;
  if (await prisma.demoPoolEnvironment.findUnique({ where: { slot }, select: { id: true } })) return false;
  await prisma.demoPoolEnvironment.create({ data: { slot, companyId: demoCompanyIdForSlot(slot), state: "PREPARING" } });
  return true;
}

async function main() {
  const now = new Date();
  for (const slot of slots) {
    if (!Number.isInteger(slot) || slot < 1 || slot > DEMO_MAX_SLOTS) throw new Error(`Place hors réserve : ${slot}`);
    const env = await prisma.demoPoolEnvironment.findUnique({ where: { slot }, select: { state: true, leaseExpiresAt: true } });
    const leased = env?.state === "LEASED" && env.leaseExpiresAt !== null && env.leaseExpiresAt > now;
    if (!apply) {
      console.log(`place ${slot} : ${env ? env.state : "absente"}${leased ? " (prêt en cours, sautée)" : " → réécrite"}`);
      continue;
    }
    if (!(await claim(slot, now))) {
      console.log(`place ${slot} sautée : prêtée à un visiteur jusqu'à ${env?.leaseExpiresAt?.toISOString()}`);
      continue;
    }
    const started = Date.now();
    try {
      const deleted = await emptyDemoCompany(demoCompanyIdForSlot(slot));
      // Signe de vie : une place « en préparation » depuis plus de 10 min peut être reprise par un visiteur.
      await prisma.demoPoolEnvironment.update({ where: { slot }, data: { state: "PREPARING" } });
      const written = await provisionDemoEnvironment(slot, new Date());
      await prisma.demoPoolEnvironment.update({ where: { slot }, data: { state: "READY", preparedAt: new Date(), lastError: null } });
      console.log(`place ${slot} réécrite en ${Math.round((Date.now() - started) / 1000)} s (${deleted} anciennes lignes effacées par lots ; écriture ${Math.round(written.ms / 1000)} s)`);
    } catch (error) {
      await prisma.demoPoolEnvironment
        .update({ where: { slot }, data: { state: "READY", preparedAt: null, lastError: String(error).slice(0, 500) } })
        .catch(() => undefined);
      throw error;
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
