/**
 * AUDIT-MVP (I4, RG-05) : fige le taux de TVA et le nom du produit sur les lignes des commandes données,
 * comme le prix au verrouillage. La facture d'une période lit ces valeurs : une correction du taux ou un
 * renommage du produit en cours de mois ne change plus les livraisons déjà faites. Seules les lignes pas
 * encore figées sont touchées (idempotent).
 */
import type { PrismaClient } from "@prisma/client";

type FreezeTx = Pick<PrismaClient, "orderLine" | "product">;

export async function freezeLineVatAndName(tx: FreezeTx, companyId: string, orderIds: readonly string[]): Promise<number> {
  if (orderIds.length === 0) return 0;
  const lines = (
    await tx.orderLine.findMany({
      where: { companyId, orderId: { in: [...orderIds] } },
      select: { id: true, productId: true, vatRateFrozenBasisPoints: true },
    })
  ).filter((line) => line.vatRateFrozenBasisPoints === null || line.vatRateFrozenBasisPoints === undefined);
  if (lines.length === 0) return 0;
  const products = await tx.product.findMany({
    where: { companyId, id: { in: [...new Set(lines.map((line) => line.productId))] } },
    select: { id: true, name: true, vatRateBasisPoints: true },
  });
  for (const product of products) {
    const ids = lines.filter((line) => line.productId === product.id).map((line) => line.id);
    await tx.orderLine.updateMany({
      where: { companyId, id: { in: ids } },
      data: { vatRateFrozenBasisPoints: product.vatRateBasisPoints, productNameFrozen: product.name },
    });
  }
  return lines.length;
}
