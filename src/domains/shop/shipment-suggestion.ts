/**
 * CADENCIER-1 (décision de Théo du 1er décembre 2026) — quantités suggérées pour les envois aux points de vente.
 *
 * Pour un point de vente, un produit et un jour d'envoi, Annona regarde les ventes calculées à la clôture du soir
 * (lot 2, demande 7 : stock du matin + reçu en bon état − reste du soir) **le même jour de la semaine** pendant les
 * dernières semaines, et en fait la moyenne arrondie. Exemple : un lundi, la suggestion est la moyenne des ventes
 * des 4 lundis précédents. Le laboratoire garde la main : le nombre n'est qu'une suggestion, rien n'est enregistré
 * tant qu'il n'a pas validé l'envoi (lot 2, demande 5 : les envois sont décidés par le laboratoire).
 *
 * Seuls les jours effectivement clôturés comptent (un jour sans clôture n'est pas un jour à zéro vente). Sans
 * aucune clôture sur ces jours-là, pas de suggestion.
 */

/** Nombre de semaines regardées en arrière. */
export const SUGGESTION_WEEKS = 4;

export interface ClosedDay {
  productId: string;
  /** « AAAA-MM-JJ ». */
  date: string;
  sold: number;
}

export interface ShipmentSuggestion {
  productId: string;
  quantity: number;
  /** Nombre de jours de clôture pris en compte (au plus `SUGGESTION_WEEKS`). */
  days: number;
}

function shiftDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** Jours regardés pour un envoi du `date` : le même jour de la semaine, 1 à `weeks` semaines avant. */
export function suggestionDays(date: string, weeks = SUGGESTION_WEEKS): string[] {
  return Array.from({ length: weeks }, (_, index) => shiftDays(date, -7 * (index + 1)));
}

/** Suggestions d'un point de vente pour un jour d'envoi, à partir de ses clôtures (les autres jours sont ignorés). */
export function suggestShipment(date: string, closes: ReadonlyArray<ClosedDay>, weeks = SUGGESTION_WEEKS): ShipmentSuggestion[] {
  const days = new Set(suggestionDays(date, weeks));
  const byProduct = new Map<string, number[]>();
  for (const close of closes) {
    if (!days.has(close.date)) continue;
    const sales = byProduct.get(close.productId) ?? [];
    sales.push(Math.max(0, close.sold));
    byProduct.set(close.productId, sales);
  }
  return [...byProduct].map(([productId, sales]) => ({
    productId,
    quantity: Math.round(sales.reduce((sum, value) => sum + value, 0) / sales.length),
    days: sales.length,
  }));
}
