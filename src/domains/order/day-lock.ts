/**
 * Verrou consultatif PostgreSQL d'une date de livraison d'une entreprise (LOCK-1, RG-01).
 *
 * Pris par chaque transaction du verrouillage (`order-lock.service.ts`) et, depuis AUDIT-MVP (I1),
 * par chaque écriture du client sur une commande : une validation envoyée à 16h59 et le verrouillage
 * de 17h s'exécutent l'un après l'autre, jamais en même temps. Module à part pour éviter un import
 * circulaire entre le service des commandes du client et celui du verrouillage.
 */
import type { PrismaClient } from "@prisma/client";

export async function acquireDayLock(tx: Pick<PrismaClient, "$queryRaw">, companyId: string, date: string) {
  const key = `lock-day:${companyId}:${date}`;
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${key}))`;
}

/**
 * Heure de référence avancée du temps réellement écoulé depuis `startedAt` (millisecondes). L'heure
 * limite est revérifiée avec elle une fois le verrou obtenu : une écriture qui a attendu la fin du
 * verrouillage est alors refusée. `now` reste injectable dans les tests.
 */
export function elapsedClock(now: Date, startedAt: number): Date {
  return new Date(now.getTime() + Math.max(0, Date.now() - startedAt));
}
