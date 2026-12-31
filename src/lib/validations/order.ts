import { z } from "zod";
import { MAX_PACKAGES } from "@/domains/round/round-rules";

/**
 * Saisies du portail client (CMD-1 : CLI-04, CLI-05, CLI-08, CLI-09, RG-08). La date est un jour civil
 * « AAAA-MM-JJ » ; le créneau est toujours un identifiant de la liste, jamais une heure libre (RG-08).
 */
export const MAX_LINE_QUANTITY = 9999;
export const MAX_ORDER_LINES = 300;

const id = z.string().trim().min(1).max(64);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date de livraison invalide.");

export const orderLineSchema = z
  .object({
    productId: id,
    quantity: z.number().int("Quantité entière.").min(1, "Quantité minimale : 1.").max(MAX_LINE_QUANTITY, "Quantité maximale : 9 999."),
    /** Lot 2, demande 10 : gros gâteau, taille choisie (prix restaurant de la taille) et inscription facultative. */
    sizeId: id.nullable().optional(),
    inscription: z.string().trim().max(120, "Inscription : 120 caractères au plus.").nullable().optional(),
    /** RETOURS-2 : allergies ou instructions propres à ce produit, facultatives. */
    note: z.string().trim().max(300, "Allergies / instructions : 300 caractères au plus.").nullable().optional(),
  })
  .strict();

/** Lot 2, demande 10 : article du catalogue des restaurants pour une taille de gros gâteau (« produit::taille »). */
export function cakeArticleId(productId: string, sizeId: string): string {
  return `${productId}::${sizeId}`;
}

export function parseCakeArticleId(articleId: string): { productId: string; sizeId: string | null } {
  const [productId, sizeId] = articleId.split("::");
  return { productId: productId!, sizeId: sizeId ?? null };
}

export const saveOrderSchema = z
  .object({
    deliveryDate: date,
    slotId: id,
    lines: z.array(orderLineSchema).min(1, "Ajoutez au moins un produit.").max(MAX_ORDER_LINES),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

export const reorderSchema = z.object({ deliveryDate: date, slotId: id }).strict();

export const orderLookupSchema = z.object({ date, slotId: id });

const recurringFields = {
  label: z.string().trim().max(80).nullable().optional(),
  slotId: id.optional(),
  /** Lot 1, demande 1 : matin, soir, ou les deux (une commande type par moment). */
  slotIds: z
    .array(id)
    .min(1, "Choisissez matin, soir, ou les deux.")
    .max(2)
    .refine((ids) => new Set(ids).size === ids.length, "Moment en double.")
    .optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1, "Choisissez au moins un jour.").max(7),
  lines: z.array(orderLineSchema).min(1, "Ajoutez au moins un produit.").max(MAX_ORDER_LINES),
  active: z.boolean().optional(),
};

export const recurringOrderSchema = z
  .object(recurringFields)
  .strict()
  .refine((value) => Boolean(value.slotId || value.slotIds?.length), { message: "Choisissez matin, soir, ou les deux.", path: ["slotIds"] });

export const updateRecurringOrderSchema = z.object(recurringFields).partial().strict();

export type OrderLineInput = z.infer<typeof orderLineSchema>;
export type SaveOrderInput = z.infer<typeof saveOrderSchema>;
export type ReorderInput = z.infer<typeof reorderSchema>;
export type RecurringOrderInput = z.infer<typeof recurringOrderSchema>;
export type UpdateRecurringOrderInput = z.infer<typeof updateRecurringOrderSchema>;

/** LOCK-1 — correction d'une commande par l'administrateur (ADM-05) : lignes complètes après correction. */
export const adminCorrectOrderSchema = z
  .object({
    // Relecture d’Orso (19 novembre) : une ligne existante est désignée par son identifiant (deux tailles du même gâteau).
    lines: z.array(orderLineSchema.extend({ lineId: id.nullable().optional() })).min(1, "Ajoutez au moins un produit.").max(MAX_ORDER_LINES),
    note: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

export const adminCancelOrderSchema = z.object({ note: z.string().trim().max(300).nullable().optional() }).strict();

/** LOCK-1 / BOU-1 — jour consulté (ADM-04, BOU-01) et filtres de la liste du jour. */
export const dayQuerySchema = z.object({ date });
export const adminOrdersQuerySchema = z.object({
  date,
  merchantId: id.optional(),
  roundId: id.optional(),
  /** Lot 1, demande 6 : vue ouverte depuis un chiffre du tableau de bord. */
  view: z.enum(["active", "delivered", "remaining", "incidents"]).optional(),
});

/** BOU-05 et BOU-06. */
export const preparedSchema = z
  .object({
    prepared: z.boolean(),
    /** COLIS-2 : obligatoire pour marquer préparée (vérifié par `setOrderPrepared`). */
    packages: z.number().int("Nombre de colis entier.").min(1, "Au moins 1 colis.").max(MAX_PACKAGES, `${MAX_PACKAGES} colis au plus.`).optional(),
  })
  .strict();
export const shortageSchema = z
  .object({ quantityDelivered: z.number().int("Quantité entière.").min(0, "Quantité minimale : 0.").max(MAX_LINE_QUANTITY) })
  .strict();

export type AdminCorrectOrderInput = z.infer<typeof adminCorrectOrderSchema>;

/** Lot 1, demande 8 : consignes d'accès saisies par le client (texte libre, 500 caractères au plus). */
export const merchantAccessSchema = z
  .object({ accessInstructions: z.string().max(500, "Consignes d'accès : 500 caractères au plus.").nullable() })
  .strict();
