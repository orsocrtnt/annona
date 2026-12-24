/**
 * STRIPE-1 (PLA-05) — TVA des abonnements vendus par Annona. Rien à voir avec la TVA des factures d'un
 * fournisseur à ses clients (`src/domains/invoice`).
 *
 * Décision d'Orso (23 décembre 2026) : vente par une micro-entreprise en franchise de TVA. Seuil dépassé :
 * 1. passer `SUBSCRIPTION_VAT_REGIME` à « standard » : le taux de 20 % revient au paiement, « HT » dans les écrans ;
 * 2. lancer `npm run stripe:sync` (crée le taux de 20 % s'il manque) ;
 * 3. chez Stripe, poser ce taux et retirer le pied de page sur les abonnements déjà en cours : ils gardent le
 *    régime de leur souscription.
 *
 * Module sans dépendance serveur.
 */
export type SubscriptionVatRegime = "franchise" | "standard";

export const SUBSCRIPTION_VAT_REGIME: SubscriptionVatRegime = "franchise";

/** Mention obligatoire sur les factures d'une entreprise en franchise de TVA. */
export const VAT_EXEMPTION_NOTE = "TVA non applicable, art. 293 B du CGI";

export interface SubscriptionVatWording {
  perMonth: string;
  perMonthShort: string;
  note: string;
}

export function subscriptionVatWording(regime: SubscriptionVatRegime = SUBSCRIPTION_VAT_REGIME): SubscriptionVatWording {
  return regime === "franchise"
    ? { perMonth: "par mois", perMonthShort: "/ mois", note: VAT_EXEMPTION_NOTE }
    : { perMonth: "HT par mois", perMonthShort: "HT / mois", note: "TVA 20 % en plus" };
}
