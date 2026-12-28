/**
 * STRIPE-1 (ENF-04, RG-06) — livraisons regroupées par une facture : date, référence et montant HT livré.
 *
 * Elles se lisent dans les commandes. Quand les données d'une entreprise partie sont supprimées, ses factures
 * restent 10 ans : leurs livraisons sont alors figées dans le journal (une entrée par facture) avant la
 * suppression des commandes, pour que le PDF garde exactement le même contenu.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { deliveredAmountCents } from "@/domains/invoice/invoice-builder";
import { dbDateKey } from "@/domains/invoice/billing-period";

export const INVOICE_ORDERS_ARGS = {
  where: { status: "DELIVERED" },
  orderBy: [{ deliveryDate: "asc" }, { reference: "asc" }],
  select: {
    reference: true,
    deliveryDate: true,
    lines: { select: { quantityOrdered: true, quantityDelivered: true, unitPriceFrozenCents: true, promoQuantity: true, promoUnitPriceCents: true } },
  },
} satisfies Prisma.Invoice$ordersArgs;

type InvoicedOrder = Prisma.OrderGetPayload<{ select: (typeof INVOICE_ORDERS_ARGS)["select"] }>;

export interface InvoiceDelivery {
  reference: string;
  /** AAAA-MM-JJ. */
  date: string;
  amountCents: number;
  /** Au moins une ligne livrée en quantité moindre. */
  shortage: boolean;
}

export function invoiceDeliveries(orders: readonly InvoicedOrder[]): InvoiceDelivery[] {
  return orders.map((order) => ({
    reference: order.reference,
    date: dbDateKey(order.deliveryDate),
    amountCents: order.lines.reduce((sum, line) => sum + deliveredAmountCents(line), 0),
    shortage: order.lines.some((line) => line.quantityDelivered !== null && line.quantityDelivered < line.quantityOrdered),
  }));
}

const ARCHIVE_ENTRY = { entityType: "Invoice", action: "DELIVERIES_ARCHIVED" } as const;

/** Entrée du journal qui garde les livraisons d'une facture. */
export function archivedDeliveriesEntry(companyId: string, invoiceId: string, deliveries: InvoiceDelivery[]): Prisma.AuditLogCreateManyInput {
  return { companyId, entityId: invoiceId, ...ARCHIVE_ENTRY, after: { deliveries } as unknown as Prisma.InputJsonObject };
}

export async function readArchivedDeliveries(db: Pick<PrismaClient, "auditLog">, companyId: string, invoiceId: string): Promise<InvoiceDelivery[]> {
  const entry = await db.auditLog.findFirst({ where: { companyId, entityId: invoiceId, ...ARCHIVE_ENTRY }, select: { after: true } });
  return (entry?.after as { deliveries?: InvoiceDelivery[] } | null)?.deliveries ?? [];
}
