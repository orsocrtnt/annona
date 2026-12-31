/**
 * LOCK-1 — back-office des commandes de l'administrateur (ADM-04, ADM-05, RG-10).
 *
 * - Liste des commandes d'un jour, filtrable par client et par tournée (ADM-04).
 * - Correction d'une commande, y compris après l'heure limite : quantités, ajout et retrait de ligne,
 *   annulation (ADM-05). Chaque correction écrit une ligne de journal (auteur, date, entité, action,
 *   avant / après), avant comme après l'heure limite ; `afterCutoff` le précise (RG-10).
 * - Une commande livrée ou annulée n'est plus corrigée ici (avoir : FACT-1).
 *
 * L'entreprise vient toujours de la session (PLA-01) : un identifiant d'une autre entreprise est
 * introuvable (404).
 */
import type { OrderStatus, PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { cakeSizePrice, computeTotals, loadAppliedPricesByMerchant } from "@/domains/catalog/pricing";
import { lineVariantKey, slotLabel } from "@/domains/order/merchant-order.service";
import type {
  AdminOrderDay,
  AdminOrderDetail,
  AdminOrderHistoryEntry,
  AdminOrderLine,
  AdminOrderRow,
  AdminOrderView,
} from "@/domains/order/admin-order.types";
import {
  describeOrderAudit,
  ORDER_AUDIT_ENTITY,
  writeOrderAudit,
  type AuditLineSnapshot,
  type OrderAuditSnapshot,
} from "@/domains/order/order-audit";
import { deliveryDateKey, deliveryDateToDb, isOrderEditable, orderCutoffInstant } from "@/domains/order/order-deadline";
import type { DayLockState } from "@/domains/order/order-lock.service";
import { freezeLineVatAndName } from "@/domains/order/line-freeze";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";
import { fr } from "@/lib/i18n/fr";
import type { OrderLineInput } from "@/lib/validations/order";

export type AdminOrderDb = Pick<
  PrismaClient,
  | "company"
  | "merchant"
  | "slot"
  | "product"
  | "merchantPrice"
  | "order"
  | "orderLine"
  | "round"
  | "stop"
  | "auditLog"
  | "user"
  | "invoice"
  | "$transaction"
>;

export interface AdminActor {
  companyId: string;
  userId: string;
}

const t = fr.adminOrders.errors;
/** Statuts qui ne se corrigent plus ici. */
const FINAL_STATUSES: readonly OrderStatus[] = ["DELIVERED", "CANCELLED"];
/** Statuts dont les prix sont figés (RG-05) : une ligne ajoutée l'est aussitôt. */
const FROZEN_STATUSES: readonly OrderStatus[] = ["LOCKED", "PREPARED"];

/**
 * RG-10 : correction « après l'heure limite » — heure limite passée, ou commande déjà verrouillée
 * (verrouillage simulé en recette, ou date verrouillée en avance).
 */
function isAfterCutoff(order: { deliveryDate: Date; status: OrderStatus }, company: { cutoffTime: string; timezone: string }, now: Date) {
  return !isOrderEditable(order.deliveryDate, now, company.cutoffTime, company.timezone) || ["LOCKED", "PREPARED", "DELIVERED"].includes(order.status);
}

const personName = (user: { firstName: string; lastName: string } | undefined) =>
  user ? `${user.firstName} ${user.lastName}`.trim() : null;

// ---------------------------------------------------------------------------
// Liste du jour (ADM-04)
// ---------------------------------------------------------------------------

/** Lot 1, demande 6 : mêmes définitions que les chiffres du tableau de bord (`round-live.service.ts`). */
export function matchesView(row: Pick<AdminOrderRow, "status" | "stopStatus" | "incident">, view: AdminOrderView | null): boolean {
  switch (view) {
    case "active":
      return row.status !== "DRAFT" && row.status !== "CANCELLED";
    case "delivered":
      return row.stopStatus === "DELIVERED";
    case "remaining":
      return row.stopStatus === "PENDING";
    case "incidents":
      return row.incident;
    default:
      return true;
  }
}

export async function listAdminOrders(
  companyId: string,
  day: DayLockState,
  filters: { merchantId?: string | null; roundId?: string | null; view?: AdminOrderView | null },
  db: AdminOrderDb = prisma
): Promise<AdminOrderDay> {
  const deliveryDate = deliveryDateToDb(day.date);
  const orders = await db.order.findMany({
    where: { companyId, deliveryDate },
    select: { id: true, reference: true, merchantId: true, slotId: true, status: true, origin: true },
  });
  const orderIds = orders.map((order) => order.id);
  const [lines, merchants, slots, stops, rounds, audits] = await Promise.all([
    db.orderLine.findMany({
      where: { companyId, orderId: { in: orderIds } },
      select: { orderId: true, productId: true, quantityOrdered: true, quantityDelivered: true, unitPriceFrozenCents: true, promoQuantity: true, promoUnitPriceCents: true },
    }),
    db.merchant.findMany({ where: { companyId, id: { in: [...new Set(orders.map((order) => order.merchantId))] } }, select: { id: true, name: true, tradeName: true } }),
    db.slot.findMany({ where: { companyId }, select: { id: true, label: true, startTime: true, endTime: true } }),
    db.stop.findMany({ where: { companyId, orderId: { in: orderIds } }, select: { orderId: true, roundId: true, sequence: true, status: true, incidentAt: true } }),
    db.round.findMany({ where: { companyId, date: deliveryDate }, select: { id: true, name: true, slotId: true, status: true, driverId: true } }),
    db.auditLog.findMany({ where: { companyId, entityType: ORDER_AUDIT_ENTITY, entityId: { in: orderIds } }, select: { entityId: true, action: true } }),
  ]);
  // Lot 1, demande 9 : livreurs et prix ne dépendent pas l'un de l'autre, lus en parallèle.
  const [drivers, prices] = await Promise.all([
    db.user.findMany({
      where: { companyId, id: { in: rounds.map((round) => round.driverId).filter((id): id is string => Boolean(id)) } },
      select: { id: true, firstName: true, lastName: true },
    }),
    loadAppliedPricesByMerchant(
      db,
      companyId,
      [...new Set(orders.map((order) => order.merchantId))],
      [...new Set(lines.map((line) => line.productId))]
    ),
  ]);
  const merchantName = new Map(merchants.map((merchant) => [merchant.id, merchant.tradeName || merchant.name]));
  const slotById = new Map(slots.map((slot) => [slot.id, slot]));
  const stopByOrder = new Map(stops.map((stop) => [stop.orderId, stop]));
  const roundById = new Map(rounds.map((round) => [round.id, round]));
  const driverName = new Map(drivers.map((driver) => [driver.id, personName(driver)]));
  const corrected = new Set(audits.filter((audit) => audit.action.startsWith("ADMIN_")).map((audit) => audit.entityId));

  const all: AdminOrderRow[] = orders.map((order) => {
    const own = lines.filter((line) => line.orderId === order.id);
    const merchantPrices = prices.get(order.merchantId);
    const totals = computeTotals(
      own.map((line) => ({
        quantity: line.quantityOrdered,
        unitPriceCents: line.unitPriceFrozenCents ?? merchantPrices?.get(line.productId)?.unitPriceCents ?? 0,
        vatRateBasisPoints: merchantPrices?.get(line.productId)?.vatRateBasisPoints ?? 0,
        promoQuantity: line.promoQuantity,
        promoUnitPriceCents: line.promoUnitPriceCents,
      }))
    );
    const slot = slotById.get(order.slotId);
    const stop = stopByOrder.get(order.id);
    const round = stop ? roundById.get(stop.roundId) : undefined;
    return {
      id: order.id,
      reference: order.reference,
      merchant: { id: order.merchantId, name: merchantName.get(order.merchantId) ?? "" },
      slot: { id: order.slotId, label: slot ? slotLabel(slot) : "", startTime: slot?.startTime ?? "" },
      status: order.status,
      origin: order.origin,
      round: round ? { id: round.id, name: round.name ?? "" } : null,
      stopSequence: stop?.sequence ?? null,
      lineCount: own.length,
      itemCount: totals.itemCount,
      subtotalCents: totals.subtotalCents,
      shortage: own.some((line) => line.quantityDelivered !== null && line.quantityDelivered < line.quantityOrdered),
      corrected: corrected.has(order.id),
      stopStatus: stop && round && round.status !== "CANCELLED" ? stop.status : null,
      incident: Boolean(stop && round && round.status !== "CANCELLED" && stop.incidentAt),
    };
  });
  all.sort(
    (a, b) =>
      a.slot.startTime.localeCompare(b.slot.startTime) ||
      (a.round?.name ?? "~").localeCompare(b.round?.name ?? "~", "fr") ||
      (a.stopSequence ?? 9999) - (b.stopSequence ?? 9999) ||
      a.merchant.name.localeCompare(b.merchant.name, "fr")
  );

  const filtered = all.filter(
    (row) =>
      (!filters.merchantId || row.merchant.id === filters.merchantId) &&
      (!filters.roundId || (filters.roundId === "none" ? row.round === null : row.round?.id === filters.roundId)) &&
      matchesView(row, filters.view ?? null)
  );
  return {
    date: day.date,
    cutoffAt: day.cutoffAt.toISOString(),
    closed: day.closed,
    lockedAt: day.lockedAt?.toISOString() ?? null,
    lockFailed: day.lockFailed ?? false,
    merchants: [...new Map(all.map((row) => [row.merchant.id, row.merchant])).values()].sort((a, b) => a.name.localeCompare(b.name, "fr")),
    rounds: rounds
      .map((round) => ({ id: round.id, name: round.name ?? "", status: round.status, driverName: round.driverId ? driverName.get(round.driverId) ?? null : null }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr")),
    orders: filtered,
    total: all.length,
  };
}

// ---------------------------------------------------------------------------
// Détail et journal
// ---------------------------------------------------------------------------

async function findOrder(db: Pick<AdminOrderDb, "order">, companyId: string, orderId: string) {
  const order = await db.order.findFirst({ where: { id: orderId, companyId } });
  if (!order) throw new DomainRuleError(404, t.notFound, "ORDER_NOT_FOUND");
  return order;
}

/**
 * FACT-1 : une commande facturée ne se corrige plus et ne s'annule plus (la facture émise ne change
 * jamais). Refus explicite ; la rectification passe par un avoir, hors application à ce stade.
 */
async function assertNotInvoiced(db: Pick<AdminOrderDb, "invoice">, companyId: string, order: { invoiceId: string | null }) {
  if (!order.invoiceId) return;
  const invoice = await db.invoice.findFirst({ where: { id: order.invoiceId, companyId }, select: { reference: true } });
  throw new DomainRuleError(409, fr.invoices.errors.orderInvoiced(invoice?.reference ?? ""), "ORDER_INVOICED");
}

async function loadHistory(db: AdminOrderDb, companyId: string, orderId: string): Promise<AdminOrderHistoryEntry[]> {
  const rows = await db.auditLog.findMany({
    where: { companyId, entityType: ORDER_AUDIT_ENTITY, entityId: orderId },
    select: { id: true, actorId: true, action: true, before: true, after: true, createdAt: true },
  });
  const actors = await db.user.findMany({
    where: { companyId, id: { in: [...new Set(rows.map((row) => row.actorId).filter((id): id is string => Boolean(id)))] } },
    select: { id: true, firstName: true, lastName: true },
  });
  const names = new Map(actors.map((actor) => [actor.id, personName(actor)]));
  return rows
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((row) => ({
      id: row.id,
      at: row.createdAt.toISOString(),
      actorName: (row.actorId && names.get(row.actorId)) || fr.orderHistory.system,
      action: row.action,
      afterCutoff: Boolean((row.after as OrderAuditSnapshot | null)?.afterCutoff),
      changes: describeOrderAudit(row.action, row.before, row.after),
    }));
}

export async function getAdminOrder(companyId: string, orderId: string, now = new Date(), db: AdminOrderDb = prisma): Promise<AdminOrderDetail> {
  const order = await findOrder(db, companyId, orderId);
  const company = await db.company.findUnique({ where: { id: companyId }, select: { cutoffTime: true, timezone: true } });
  if (!company) throw new DomainRuleError(404, t.notFound, "ORDER_NOT_FOUND");
  const invoice = order.invoiceId ? await db.invoice.findFirst({ where: { id: order.invoiceId, companyId }, select: { id: true, reference: true } }) : null;
  const [lineRows, merchant, slot, stop] = await Promise.all([
    db.orderLine.findMany({ where: { companyId, orderId } }),
    db.merchant.findFirst({ where: { id: order.merchantId, companyId }, select: { id: true, name: true, tradeName: true, address: true, city: true } }),
    db.slot.findFirst({ where: { id: order.slotId, companyId }, select: { id: true, label: true, startTime: true, endTime: true } }),
    db.stop.findFirst({ where: { companyId, orderId }, select: { roundId: true, sequence: true } }),
  ]);
  const round = stop ? await db.round.findFirst({ where: { id: stop.roundId, companyId }, select: { id: true, name: true, status: true, driverId: true } }) : null;
  const driver = round?.driverId ? await db.user.findFirst({ where: { id: round.driverId, companyId }, select: { firstName: true, lastName: true } }) : null;
  const productIds = lineRows.map((line) => line.productId);
  const sizeIds = [...new Set(lineRows.map((line) => line.sizeId).filter((id): id is string => Boolean(id)))];
  const servingsOf = new Map(
    sizeIds.length
      ? (await (db as unknown as Pick<PrismaClient, "productSize">).productSize.findMany({ where: { companyId, id: { in: sizeIds } }, select: { id: true, servings: true } })).map((size) => [size.id, size.servings])
      : []
  );
  const [products, prices, history] = await Promise.all([
    db.product.findMany({ where: { companyId, id: { in: productIds } }, select: { id: true, name: true, unit: true, sortOrder: true } }),
    loadAppliedPricesByMerchant(db, companyId, [order.merchantId], productIds),
    loadHistory(db, companyId, orderId),
  ]);
  const productById = new Map(products.map((product) => [product.id, product]));
  const applied = prices.get(order.merchantId);
  const lines: AdminOrderLine[] = lineRows
    .map((line) => {
      const product = productById.get(line.productId);
      const price = applied?.get(line.productId);
      return {
        id: line.id,
        productId: line.productId,
        // Lot 2, demandes 9 et 10 : « Castel · 10 personnes « Bon anniversaire Julie » ».
        name: [product?.name ?? "", line.sizeId ? `· ${servingsOf.get(line.sizeId) ?? "?"} personnes` : null, line.inscription ? `« ${line.inscription} »` : null].filter(Boolean).join(" "),
        unit: product?.unit ?? "",
        note: line.note ?? null,
        quantityOrdered: line.quantityOrdered,
        quantityDelivered: line.quantityDelivered,
        unitPriceCents: line.unitPriceFrozenCents ?? price?.unitPriceCents ?? 0,
        frozen: line.unitPriceFrozenCents !== null,
        vatRateBasisPoints: price?.vatRateBasisPoints ?? 0,
        promoQuantity: line.promoQuantity,
        promoUnitPriceCents: line.promoUnitPriceCents,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const promo = (line: AdminOrderLine) => ({ promoQuantity: line.promoQuantity, promoUnitPriceCents: line.promoUnitPriceCents });
  const ordered = computeTotals(lines.map((line) => ({ quantity: line.quantityOrdered, unitPriceCents: line.unitPriceCents, vatRateBasisPoints: line.vatRateBasisPoints, ...promo(line) })));
  const delivered = computeTotals(
    lines.map((line) => ({ quantity: line.quantityDelivered ?? line.quantityOrdered, unitPriceCents: line.unitPriceCents, vatRateBasisPoints: line.vatRateBasisPoints, ...promo(line) }))
  );
  const cutoffAt = orderCutoffInstant(order.deliveryDate, company.cutoffTime, company.timezone);
  return {
    id: order.id,
    reference: order.reference,
    deliveryDate: deliveryDateKey(order.deliveryDate),
    cutoffAt: cutoffAt.toISOString(),
    afterCutoff: isAfterCutoff(order, company, now),
    status: order.status,
    origin: order.origin,
    notes: order.notes,
    editable: !FINAL_STATUSES.includes(order.status) && !invoice,
    invoice,
    merchant: { id: order.merchantId, name: merchant ? merchant.tradeName || merchant.name : "", address: merchant?.address ?? "", city: merchant?.city ?? null },
    slot: { id: order.slotId, label: slot ? slotLabel(slot) : "" },
    round: round ? { id: round.id, name: round.name ?? "", status: round.status, driverName: personName(driver ?? undefined) } : null,
    stopSequence: stop?.sequence ?? null,
    lockedAt: order.lockedAt?.toISOString() ?? null,
    preparedAt: order.preparedAt?.toISOString() ?? null,
    lines,
    subtotalCents: ordered.subtotalCents,
    deliveredSubtotalCents: delivered.subtotalCents,
    history,
  };
}

// ---------------------------------------------------------------------------
// Corrections (ADM-05, RG-10)
// ---------------------------------------------------------------------------

function snapshot(lines: ReadonlyArray<{ productId: string; quantityOrdered: number; quantityDelivered: number | null }>, names: Map<string, string>): AuditLineSnapshot[] {
  return lines
    .map((line) => ({ productId: line.productId, name: names.get(line.productId) ?? "", quantityOrdered: line.quantityOrdered, quantityDelivered: line.quantityDelivered }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

/**
 * Nouvelle quantité livrée d'une ligne corrigée : vide si pas encore préparée ; sinon la nouvelle
 * quantité, ou le manquant déjà signalé s'il est plus petit (jamais au-dessus de la commande).
 */
export function correctedDelivered(previous: { quantityOrdered: number; quantityDelivered: number | null }, quantity: number): number | null {
  if (previous.quantityDelivered === null) return null;
  if (previous.quantityDelivered >= previous.quantityOrdered) return quantity;
  return Math.min(previous.quantityDelivered, quantity);
}

export interface AdminCorrectionLine extends OrderLineInput {
  /** Ligne existante corrigée ; absente pour un produit ajouté. */
  lineId?: string | null;
}

/**
 * Relecture d'Orso (19 novembre) : une commande peut porter deux lignes du même produit (deux tailles ou deux
 * inscriptions d'un gros gâteau, lot 2, demande 10). Une ligne existante est donc retrouvée par son identifiant,
 * jamais par son produit ; une ligne ajoutée doit être commandable par un restaurant (prix restaurant, et pas de
 * gros gâteau sans taille), sinon elle resterait sans prix figé et la commande sortirait de la facture.
 */
export async function correctAdminOrder(
  actor: AdminActor,
  orderId: string,
  input: { lines: AdminCorrectionLine[]; note?: string | null },
  now = new Date(),
  db: AdminOrderDb = prisma
) {
  if (input.lines.length === 0) throw new DomainRuleError(400, fr.order.errors.emptyOrder, "EMPTY_ORDER");
  const keys = new Set<string>();
  for (const line of input.lines) {
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 9999) throw new DomainRuleError(400, fr.order.errors.quantity, "INVALID_QUANTITY");
    const key = line.lineId ? `line:${line.lineId}` : `new:${line.productId}|${lineVariantKey(line)}`;
    if (keys.has(key)) throw new DomainRuleError(400, fr.order.errors.duplicateProduct, "DUPLICATE_PRODUCT");
    keys.add(key);
  }
  const company = await db.company.findUnique({ where: { id: actor.companyId }, select: { cutoffTime: true, timezone: true } });
  if (!company) throw new DomainRuleError(404, t.notFound, "ORDER_NOT_FOUND");

  await db.$transaction(async (tx) => {
    const order = await findOrder(tx, actor.companyId, orderId);
    await assertNotInvoiced(tx, actor.companyId, order);
    if (FINAL_STATUSES.includes(order.status)) throw new DomainRuleError(409, t.notEditable, "ORDER_NOT_EDITABLE");
    const existing = await tx.orderLine.findMany({ where: { companyId: actor.companyId, orderId } });
    const byId = new Map(existing.map((line) => [line.id, line]));
    // Compatibilité : une ligne envoyée sans identifiant qui correspond à une ligne existante (même produit, même
    // variante) la désigne ; seules les vraies nouveautés sont des ajouts.
    const claimedIds = new Set(input.lines.map((line) => line.lineId).filter((id): id is string => Boolean(id)));
    input = {
      ...input,
      lines: input.lines.map((line) => {
        if (line.lineId) return line;
        const match = existing.find((row) => !claimedIds.has(row.id) && row.productId === line.productId && (row.variantKey ?? "") === lineVariantKey(line));
        if (!match) return line;
        claimedIds.add(match.id);
        return { ...line, lineId: match.id };
      }),
    };
    for (const line of input.lines) {
      if (line.lineId && !byId.has(line.lineId)) throw new DomainRuleError(400, t.productUnavailable, "LINE_NOT_FOUND", { lineId: line.lineId });
    }
    const added = input.lines.filter((line) => !line.lineId);
    const productIds = [...new Set([...existing.map((line) => line.productId), ...input.lines.map((line) => line.productId)])];
    const [products, sizes] = await Promise.all([
      tx.product.findMany({
        where: { companyId: actor.companyId, id: { in: productIds } },
        select: { id: true, name: true, active: true, basePriceCents: true, pastryFormat: true, category: { select: { active: true, family: true } } },
      }),
      (tx as unknown as Pick<PrismaClient, "productSize">).productSize.findMany({
        where: { companyId: actor.companyId, productId: { in: productIds } },
        select: { id: true, productId: true, servings: true, restaurantPriceCents: true },
      }),
    ]);
    const productById = new Map(products.map((product) => [product.id, product]));
    const sizeById = new Map(sizes.map((size) => [size.id, size]));
    const names = new Map(products.map((product) => [product.id, product.name]));
    // Un produit ajouté doit être au catalogue des restaurants de l'entreprise (PLA-01, lot 2 demandes 4 et 10).
    const existingKeys = new Set(existing.map((line) => `${line.productId}|${line.variantKey ?? ""}`));
    for (const line of added) {
      const product = productById.get(line.productId);
      const size = line.sizeId ? sizeById.get(line.sizeId) : undefined;
      const orderable = product?.active && product.category.active && (line.sizeId
        ? product.pastryFormat === "LARGE" && size?.productId === product.id && size.restaurantPriceCents !== null
        : product.basePriceCents !== null && product.pastryFormat !== "LARGE");
      if (!orderable) throw new DomainRuleError(400, t.productUnavailable, "PRODUCT_UNAVAILABLE", { productId: line.productId });
      if (existingKeys.has(`${line.productId}|${lineVariantKey(line)}`)) throw new DomainRuleError(400, fr.order.errors.duplicateProduct, "DUPLICATE_PRODUCT");
    }

    const kept = new Map(input.lines.filter((line) => line.lineId).map((line) => [line.lineId!, line.quantity]));
    const unchanged = added.length === 0 && existing.length === kept.size && existing.every((line) => kept.get(line.id) === line.quantityOrdered);
    if (unchanged && !input.note) throw new DomainRuleError(400, t.noChange, "NO_CHANGE");

    const frozen = FROZEN_STATUSES.includes(order.status);
    const simpleAdded = added.filter((line) => !line.sizeId);
    const prices = frozen && simpleAdded.length > 0
      ? (await loadAppliedPricesByMerchant(tx, actor.companyId, [order.merchantId], simpleAdded.map((line) => line.productId))).get(order.merchantId)
      : undefined;
    const cakeAdded = added.filter((line) => line.sizeId);
    const cakePrices = cakeAdded.length > 0
      ? (await loadAppliedPricesByMerchant(tx, actor.companyId, [order.merchantId], cakeAdded.map((line) => line.productId))).get(order.merchantId)
      : undefined;
    const removedIds = existing.filter((line) => !kept.has(line.id)).map((line) => line.id);
    if (removedIds.length > 0) await tx.orderLine.deleteMany({ where: { companyId: actor.companyId, id: { in: removedIds } } });
    const afterLines: Array<{ productId: string; quantityOrdered: number; quantityDelivered: number | null }> = [];
    for (const line of input.lines) {
      const previous = line.lineId ? byId.get(line.lineId) : undefined;
      if (previous) {
        const quantityDelivered = correctedDelivered(previous, line.quantity);
        if (previous.quantityOrdered !== line.quantity || previous.quantityDelivered !== quantityDelivered) {
          // Lot 1, demande 2 : la part promo retenue à la validation ne grandit jamais après coup.
          const promoQuantity = Math.min(previous.promoQuantity, line.quantity);
          await tx.orderLine.update({
            where: { id: previous.id },
            data: { quantityOrdered: line.quantity, quantityDelivered, ...(promoQuantity !== previous.promoQuantity ? { promoQuantity } : {}) },
          });
        }
        afterLines.push({ productId: previous.productId, quantityOrdered: line.quantity, quantityDelivered });
      } else {
        const quantityDelivered = order.status === "PREPARED" ? line.quantity : null;
        const size = line.sizeId ? sizeById.get(line.sizeId) : undefined;
        await tx.orderLine.create({
          data: {
            companyId: actor.companyId,
            orderId,
            productId: line.productId,
            quantityOrdered: line.quantity,
            quantityDelivered,
            // Gros gâteau : prix de la taille pour ce client, figé tout de suite (comme à la commande du restaurant).
            unitPriceFrozenCents: size ? cakeSizePrice(size, cakePrices?.get(line.productId)) : frozen ? prices?.get(line.productId)?.unitPriceCents ?? null : null,
            ...(size ? { sizeId: size.id, inscription: line.inscription?.trim() || null, variantKey: lineVariantKey(line) } : {}),
          },
        });
        afterLines.push({ productId: line.productId, quantityOrdered: line.quantity, quantityDelivered });
      }
    }
    // BOU-05 : la ligne qui restait à préparer est retirée, tout le reste est coché : la commande est préparée.
    let status = order.status;
    if (order.status === "LOCKED") {
      const remaining = await tx.orderLine.findMany({ where: { companyId: actor.companyId, orderId }, select: { preparedAt: true } });
      if (remaining.length > 0 && remaining.every((line) => line.preparedAt)) {
        status = "PREPARED";
        await tx.order.update({ where: { id: orderId }, data: { status, preparedAt: now } });
      }
    }
    // COLIS-2 : un espace dont tous les produits ont été retirés n'a plus de colis dans la commande.
    if (order.productionPackages && order.atelierPackages) {
      const families = new Set(afterLines.map((line) => productById.get(line.productId)?.category.family ?? "BREAD"));
      if (families.size === 1) {
        await tx.order.update({ where: { id: orderId }, data: families.has("BREAD") ? { atelierPackages: null } : { productionPackages: null } });
      }
    }
    // AUDIT-MVP (I4) : une ligne ajoutée après le verrouillage reçoit aussi son taux de TVA et son nom figés.
    if (frozen) await freezeLineVatAndName(tx, actor.companyId, [orderId]);
    await writeOrderAudit(tx, {
      companyId: actor.companyId,
      actorId: actor.userId,
      orderId,
      action: "ADMIN_CORRECTION",
      before: { status: order.status, lines: snapshot(existing, names) },
      after: {
        status,
        lines: snapshot(afterLines, names),
        afterCutoff: isAfterCutoff(order, company, now),
        note: input.note ?? null,
      },
      at: now,
    });
  }, { maxWait: 10_000, timeout: 30_000 });
  return getAdminOrder(actor.companyId, orderId, now, db);
}

/**
 * ADM-05 : annulation par l'administrateur. La commande quitte sa tournée (arrêt non livré retiré,
 * arrêts suivants renumérotés) ; elle n'est ni produite ni livrée. Journalisée.
 */
export async function cancelAdminOrder(
  actor: AdminActor,
  orderId: string,
  input: { note?: string | null },
  now = new Date(),
  db: AdminOrderDb = prisma
) {
  const company = await db.company.findUnique({ where: { id: actor.companyId }, select: { cutoffTime: true, timezone: true } });
  if (!company) throw new DomainRuleError(404, t.notFound, "ORDER_NOT_FOUND");
  await db.$transaction(async (tx) => {
    const order = await findOrder(tx, actor.companyId, orderId);
    await assertNotInvoiced(tx, actor.companyId, order);
    if (FINAL_STATUSES.includes(order.status)) throw new DomainRuleError(409, t.notEditable, "ORDER_NOT_EDITABLE");
    const lines = await tx.orderLine.findMany({ where: { companyId: actor.companyId, orderId } });
    const products = await tx.product.findMany({ where: { companyId: actor.companyId, id: { in: lines.map((line) => line.productId) } }, select: { id: true, name: true } });
    await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED", cancelledAt: now } });
    const stop = await tx.stop.findFirst({ where: { companyId: actor.companyId, orderId } });
    if (stop && stop.status !== "DELIVERED") {
      await tx.stop.delete({ where: { id: stop.id } });
      const rest = (await tx.stop.findMany({ where: { companyId: actor.companyId, roundId: stop.roundId } })).sort((a, b) => a.sequence - b.sequence);
      for (const [index, other] of rest.entries()) {
        if (other.sequence !== index + 1) await tx.stop.update({ where: { id: other.id }, data: { sequence: index + 1 } });
      }
    }
    const names = new Map(products.map((product) => [product.id, product.name]));
    await writeOrderAudit(tx, {
      companyId: actor.companyId,
      actorId: actor.userId,
      orderId,
      action: "ADMIN_CANCEL",
      before: { status: order.status, lines: snapshot(lines, names) },
      after: {
        status: "CANCELLED",
        afterCutoff: isAfterCutoff(order, company, now),
        note: input.note ?? null,
      },
      at: now,
    });
  }, { maxWait: 10_000, timeout: 30_000 });
  return getAdminOrder(actor.companyId, orderId, now, db);
}
