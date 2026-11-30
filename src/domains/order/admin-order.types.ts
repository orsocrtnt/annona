import type { OrderOrigin, OrderStatus, RoundStatus } from "@prisma/client";

/** LOCK-1 — vues du back-office commandes (ADM-04, ADM-05). Montants en centimes HT. */
/**
 * Lot 1, demande 6 : vues ouvertes depuis les chiffres du tableau de bord. `active` : commandes du jour
 * (hors brouillons et annulées) ; `delivered`, `remaining`, `incidents` : selon l'arrêt de la tournée.
 */
export const ADMIN_ORDER_VIEWS = ["active", "delivered", "remaining", "incidents"] as const;
export type AdminOrderView = (typeof ADMIN_ORDER_VIEWS)[number];

export interface AdminOrderRow {
  id: string;
  reference: string;
  merchant: { id: string; name: string };
  slot: { id: string; label: string; startTime: string };
  status: OrderStatus;
  origin: OrderOrigin;
  round: { id: string; name: string } | null;
  stopSequence: number | null;
  lineCount: number;
  itemCount: number;
  subtotalCents: number;
  /** Une ligne au moins livrée en quantité réduite (BOU-06). */
  shortage: boolean;
  /** Corrigée par un administrateur (RG-10). */
  corrected: boolean;
  /** État de l'arrêt (tournée non annulée), ou null sans tournée. */
  stopStatus: "PENDING" | "DELIVERED" | "INCIDENT" | null;
  /** Problème signalé par le livreur sur cet arrêt (même livré ensuite). */
  incident: boolean;
}

export interface AdminOrderDay {
  date: string;
  cutoffAt: string;
  closed: boolean;
  /** AUDIT-MVP (I3) : heure limite passée mais verrouillage en échec : afficher une alerte bloquante. */
  lockFailed: boolean;
  lockedAt: string | null;
  merchants: Array<{ id: string; name: string }>;
  rounds: Array<{ id: string; name: string; status: RoundStatus; driverName: string | null }>;
  orders: AdminOrderRow[];
  /** Commandes du jour avant filtres. */
  total: number;
}

export interface AdminOrderLine {
  id: string;
  productId: string;
  name: string;
  unit: string;
  /** RETOURS-2 : allergies ou instructions propres à ce produit. */
  note: string | null;
  quantityOrdered: number;
  quantityDelivered: number | null;
  unitPriceCents: number;
  frozen: boolean;
  vatRateBasisPoints: number;
  /** Lot 1, demande 2 : unités au prix promo, retenues à la validation. */
  promoQuantity: number;
  promoUnitPriceCents: number | null;
}

export interface AdminOrderHistoryEntry {
  id: string;
  at: string;
  actorName: string;
  action: string;
  afterCutoff: boolean;
  changes: string[];
}

export interface AdminOrderDetail {
  id: string;
  reference: string;
  deliveryDate: string;
  cutoffAt: string;
  afterCutoff: boolean;
  status: OrderStatus;
  origin: OrderOrigin;
  notes: string | null;
  editable: boolean;
  /** FACT-1 : facture de période qui regroupe la commande (elle ne se corrige plus). */
  invoice: { id: string; reference: string } | null;
  merchant: { id: string; name: string; address: string; city: string | null };
  slot: { id: string; label: string };
  round: { id: string; name: string; status: RoundStatus; driverName: string | null } | null;
  stopSequence: number | null;
  lockedAt: string | null;
  preparedAt: string | null;
  lines: AdminOrderLine[];
  subtotalCents: number;
  deliveredSubtotalCents: number;
  history: AdminOrderHistoryEntry[];
}
