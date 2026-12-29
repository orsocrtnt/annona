/**
 * STRIPE-1 (PLA-05, étape 3) — passage entre l'offre Annona et un abonnement Stripe, sans dépendance au SDK :
 * lignes de l'abonnement → palier et options, choix → clés de prix, changement d'options → lignes à ajouter
 * ou retirer. Une ligne par morceau (socle et chaque option), prix mensuel par palier, reconnu par sa clé
 * de recherche (`lookup_key`, voir `stripeLookupKey`).
 */
import {
  PLAN_OPTION_INFO,
  allOptions,
  parseStripeLookupKey,
  stripeLookupKey,
  type PlanChoice,
  type PlanOptions,
  type PlanTier,
} from "@/domains/company/plan";

/** Métadonnées `annona` du taux de TVA et de la configuration du portail créés par `npm run stripe:sync`. */
export const STRIPE_VAT_RATE_KEY = "annona_vat_fr_20";
export const STRIPE_PORTAL_KEY = "annona_portal";

export interface StripePriceLike {
  id: string;
  lookup_key?: string | null;
  metadata?: Record<string, string> | null;
}

/**
 * Clé de recherche d'un prix. Un prix remplacé dans la grille perd la sienne au profit du nouveau, mais les abonnés
 * en cours le gardent : on le reconnaît alors à ses métadonnées (`piece`, `tier`, posées par `npm run stripe:sync`).
 */
function priceKey(price: StripePriceLike): string | null {
  if (price.lookup_key) return price.lookup_key;
  const { piece, tier } = price.metadata ?? {};
  return piece && tier ? `annona_${piece}_${tier}` : null;
}

/** Ce que le webhook lit d'un abonnement Stripe (forme de l'API `2026-12-16`). */
export interface StripeSubscriptionLike {
  id: string;
  status: string;
  customer: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  /** Anciennes versions de l'API ; depuis 2025, la fin de période est portée par chaque ligne. */
  current_period_end?: number | null;
  /** Dernière facture (demandée en entier par `expand`). */
  latest_invoice?: string | { id: string; status?: string | null } | null;
  /** Fin réelle d'un abonnement résilié. */
  ended_at?: number | null;
  items: { data: Array<{ id: string; price: StripePriceLike; current_period_end?: number | null }> };
}

/** Statuts où l'abonnement ouvre les options payées. */
const OPEN_STATUSES = new Set(["active", "trialing", "past_due"]);
/** Statuts où l'abonnement est terminé : plus aucune option payée. */
export const ENDED_STATUSES: ReadonlySet<string> = new Set(["canceled", "incomplete_expired", "unpaid"]);

export function stripeId(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export interface SubscriptionPlan {
  /** `null` : aucune ligne de socle reconnue (palier inchangé). */
  tier: PlanTier | null;
  /** `null` : statut d'attente (`incomplete`) : options inchangées. */
  options: PlanOptions | null;
  status: string;
  currentPeriodEnd: string | null;
  customerId: string | null;
  subscriptionId: string;
  /** Abonnement terminé (résilié, impayé définitivement). */
  ended: boolean;
}

/**
 * Palier et options d'après les lignes de l'abonnement : le palier est celui de la ligne du socle ; une option
 * est incluse si sa ligne est présente (option « bientôt disponible » ignorée). Abonnement terminé : aucune
 * option. Paiement initial en attente (`incomplete`) : rien ne change.
 */
export function planFromSubscription(subscription: StripeSubscriptionLike, options: { deleted?: boolean } = {}): SubscriptionPlan {
  const pieces = subscription.items.data.map((item) => parseStripeLookupKey(priceKey(item.price))).filter((piece) => piece !== null);
  const base = pieces.find((piece) => piece.piece === "base");
  const ended = options.deleted === true || ENDED_STATUSES.has(subscription.status);
  let planOptions: PlanOptions | null = null;
  if (ended) planOptions = allOptions(false);
  else if (OPEN_STATUSES.has(subscription.status)) {
    planOptions = allOptions(false);
    for (const piece of pieces) {
      if (piece.piece !== "base" && PLAN_OPTION_INFO[piece.piece].available) planOptions[piece.piece] = true;
    }
  }
  const ends = [subscription.current_period_end ?? null, ...subscription.items.data.map((item) => item.current_period_end ?? null)].filter(
    (value): value is number => typeof value === "number"
  );
  return {
    tier: base?.tier ?? null,
    options: planOptions,
    status: options.deleted ? "canceled" : subscription.status,
    currentPeriodEnd: ends.length ? new Date(Math.min(...ends) * 1000).toISOString() : null,
    customerId: stripeId(subscription.customer),
    subscriptionId: subscription.id,
    ended,
  };
}

/** Clés de prix d'un choix : le socle du palier puis chaque option achetable choisie. */
export function choiceLookupKeys(choice: PlanChoice): string[] {
  const options = [...new Set(choice.options)].filter((key) => PLAN_OPTION_INFO[key].available);
  return [stripeLookupKey("base", choice.tier), ...options.map((key) => stripeLookupKey(key, choice.tier))];
}

export type SubscriptionItemChange = { id: string; deleted: true } | { price: string };

/**
 * Lignes à envoyer à `subscriptions.update` pour passer au choix demandé : les lignes déjà au bon prix restent,
 * les autres sont retirées, les manquantes ajoutées. `priceIds` : identifiant Stripe de chaque clé de prix.
 */
export function subscriptionItemChanges(
  current: StripeSubscriptionLike["items"]["data"],
  choice: PlanChoice,
  priceIds: ReadonlyMap<string, string>
): SubscriptionItemChange[] {
  const wanted = choiceLookupKeys(choice);
  const missing = wanted.filter((key) => !priceIds.has(key));
  if (missing.length) throw new Error(`STRIPE_PRICE_MISSING:${missing.join(",")}`);
  const kept = new Set<string>();
  const changes: SubscriptionItemChange[] = [];
  for (const item of current) {
    const key = priceKey(item.price) ?? "";
    if (wanted.includes(key) && !kept.has(key)) kept.add(key);
    else changes.push({ id: item.id, deleted: true });
  }
  for (const key of wanted) if (!kept.has(key)) changes.push({ price: priceIds.get(key)! });
  return changes;
}
