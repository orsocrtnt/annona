/**
 * STRIPE-1 — catalogue Stripe d'Annona : un produit par morceau (socle et chaque option achetable), un prix
 * mensuel en euros par palier (clé de recherche `annona_<morceau>_<palier>`), la configuration du portail client
 * et, hors franchise de TVA (`subscription-vat.ts`), le taux de TVA française à 20 %.
 *
 * `planCatalog` lit seulement et rend la liste de ce qu'il faut faire ; rien n'est écrit avant `run()`.
 * Idempotent : relancé, il ne propose que ce qui manque. Un prix changé dans la grille crée un nouveau prix,
 * reprend la clé de recherche et archive l'ancien (les abonnements en cours gardent leur prix).
 */
import type Stripe from "stripe";
import {
  PLAN_OPTION_INFO,
  PLAN_OPTION_KEYS,
  PLAN_PRICES,
  PLAN_TIER_INFO,
  PLAN_TIERS,
  planPieceLabel,
  stripeLookupKey,
  stripeProductId,
  type PlanPiece,
} from "../../src/domains/company/plan";
import { SUBSCRIPTION_VAT_REGIME } from "../../src/domains/billing/subscription-vat";
import { STRIPE_PORTAL_KEY, STRIPE_VAT_RATE_KEY } from "../../src/domains/billing/stripe-plan";

/** Compte Stripe réel d'Annona (identifiant public, pas un secret). */
export const ANNONA_STRIPE_ACCOUNT = "acct_1Us6joCrf485sj01";

/**
 * Compte auquel appartient une clé réelle : Stripe l'écrit dans la clé, après « live_5 ». Une clé limitée n'a pas
 * toujours le droit de lire le compte ; ceci suffit pour ne jamais écrire dans celui de TutelLiv.
 */
export function stripeKeyAccount(key: string): string | null {
  const match = /^(?:sk|rk)_live_5(1[A-Za-z0-9]{15})/.exec(key.trim());
  return match ? `acct_${match[1]}` : null;
}

export interface CatalogAction {
  label: string;
  run(): Promise<unknown>;
}

const PORTAL_FEATURES = {
  // Changer de moyen de paiement (carte ou prélèvement SEPA, selon ce qui est activé dans le compte).
  payment_method_update: { enabled: true },
  invoice_history: { enabled: true },
  customer_update: { enabled: true, allowed_updates: ["address", "tax_id", "email", "name"] },
  subscription_cancel: { enabled: true, mode: "at_period_end" },
} satisfies Stripe.BillingPortal.ConfigurationCreateParams.Features;
const PORTAL_PROFILE = { headline: "Annona : votre abonnement" };

function portalUpToDate(portal: Stripe.BillingPortal.Configuration): boolean {
  const { features } = portal;
  return (
    portal.business_profile.headline === PORTAL_PROFILE.headline &&
    features.payment_method_update.enabled &&
    features.invoice_history.enabled &&
    features.customer_update.enabled &&
    PORTAL_FEATURES.customer_update.allowed_updates.every((field) => features.customer_update.allowed_updates.includes(field)) &&
    features.subscription_cancel.enabled &&
    features.subscription_cancel.mode === PORTAL_FEATURES.subscription_cancel.mode
  );
}

async function findProduct(stripe: Stripe, id: string): Promise<Stripe.Product | null> {
  try {
    return await stripe.products.retrieve(id);
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 404) return null;
    throw error;
  }
}

export async function planCatalog(stripe: Stripe): Promise<CatalogAction[]> {
  const actions: CatalogAction[] = [];
  const pieces: PlanPiece[] = ["base", ...PLAN_OPTION_KEYS.filter((key) => PLAN_OPTION_INFO[key].available)];

  for (const piece of pieces) {
    const id = stripeProductId(piece);
    const name = planPieceLabel(piece);
    const description = piece === "base" ? "Socle Annona : commande, production, préparation, tournées à la main, livreur, factures." : PLAN_OPTION_INFO[piece].description;
    const product = await findProduct(stripe, id);
    if (!product) {
      actions.push({ label: `produit à créer : ${name} (${id})`, run: () => stripe.products.create({ id, name, description, metadata: { annona: piece } }) });
    } else if (product.name !== name || product.description !== description || !product.active) {
      actions.push({ label: `produit à mettre à jour : ${name} (${id})`, run: () => stripe.products.update(id, { name, description, active: true }) });
    }

    for (const tier of PLAN_TIERS) {
      const lookupKey = stripeLookupKey(piece, tier);
      const amount = PLAN_PRICES[piece][tier] * 100;
      const { data } = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 10 });
      const current = data[0];
      const same =
        current &&
        current.unit_amount === amount &&
        current.currency === "eur" &&
        current.recurring?.interval === "month" &&
        current.tax_behavior === "exclusive" &&
        (typeof current.product === "string" ? current.product : current.product.id) === id;
      if (same) continue;
      actions.push({
        label: `prix à ${current ? "remplacer" : "créer"} : ${name}, ${PLAN_TIER_INFO[tier].label} = ${amount / 100} € par mois (${lookupKey})`,
        run: async () => {
          await stripe.prices.create({
            product: id,
            currency: "eur",
            unit_amount: amount,
            recurring: { interval: "month" },
            tax_behavior: "exclusive",
            lookup_key: lookupKey,
            transfer_lookup_key: true,
            nickname: `${name} · ${PLAN_TIER_INFO[tier].label}`,
            metadata: { piece, tier },
          });
          if (current) await stripe.prices.update(current.id, { active: false });
        },
      });
    }
  }

  if (SUBSCRIPTION_VAT_REGIME !== "franchise") {
    const rates = await stripe.taxRates.list({ active: true, limit: 100 });
    if (!rates.data.some((rate) => rate.metadata?.annona === STRIPE_VAT_RATE_KEY)) {
      actions.push({
        label: "taux de TVA à créer : 20 %",
        run: () =>
          stripe.taxRates.create({
            display_name: "TVA",
            description: "TVA française 20 %",
            percentage: 20,
            inclusive: false,
            country: "FR",
            jurisdiction: "FR",
            tax_type: "vat",
            metadata: { annona: STRIPE_VAT_RATE_KEY },
          }),
      });
    }
  }

  const portals = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const existing = portals.data.find((portal) => portal.metadata?.annona === STRIPE_PORTAL_KEY);
  if (!existing) {
    actions.push({
      label: "portail client à créer (factures, moyen de paiement, coordonnées, résiliation en fin de période)",
      run: () => stripe.billingPortal.configurations.create({ features: PORTAL_FEATURES, business_profile: PORTAL_PROFILE, metadata: { annona: STRIPE_PORTAL_KEY } }),
    });
  } else if (!portalUpToDate(existing)) {
    actions.push({
      label: "portail client à remettre à jour",
      run: () => stripe.billingPortal.configurations.update(existing.id, { features: PORTAL_FEATURES, business_profile: PORTAL_PROFILE }),
    });
  }
  return actions;
}

/** Montre d'abord, demande, puis écrit. Rend le nombre d'actions faites. */
export async function syncCatalog(stripe: Stripe, io: { print(line: string): void; confirm(actions: CatalogAction[]): Promise<boolean> }): Promise<number> {
  const actions = await planCatalog(stripe);
  if (actions.length === 0) {
    io.print("Catalogue déjà à jour : rien à créer.");
    return 0;
  }
  for (const action of actions) io.print(`- ${action.label}`);
  if (!(await io.confirm(actions))) {
    io.print("Abandon : rien n'a été créé.");
    return 0;
  }
  for (const action of actions) {
    await action.run();
    io.print(`fait : ${action.label}`);
  }
  return actions.length;
}
