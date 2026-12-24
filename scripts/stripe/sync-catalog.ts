/**
 * STRIPE-1 (étape 3) — crée ou retrouve le catalogue Stripe d'Annona, **en mode test seulement** :
 * un produit par morceau (socle et chaque option achetable), un prix mensuel en euros par palier (clé de
 * recherche `annona_<morceau>_<palier>`), la configuration du portail client et, hors franchise de TVA
 * (`subscription-vat.ts`), le taux de TVA française à 20 %.
 * Idempotent : relancé, il ne crée que ce qui manque ; un prix changé dans la grille crée un nouveau prix,
 * reprend la clé de recherche et archive l'ancien (les abonnements en cours gardent leur prix).
 *
 * Lancement : `npm run stripe:sync` (lit `STRIPE_SECRET_KEY` dans `.env.local`, jamais affichée).
 */
import Stripe from "stripe";
import { readStripeConfig } from "../../src/lib/billing/stripe-config";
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

async function main() {
  const config = readStripeConfig();
  if (!config) {
    console.error("STRIPE_SECRET_KEY absente ou pas une clé de test (sk_test_…) : rien n'est fait.");
    process.exit(1);
  }
  const stripe = new Stripe(config.secretKey, { appInfo: { name: "Annona catalogue" } });
  const pieces: PlanPiece[] = ["base", ...PLAN_OPTION_KEYS.filter((key) => PLAN_OPTION_INFO[key].available)];
  const report: string[] = [];

  for (const piece of pieces) {
    const id = stripeProductId(piece);
    const name = planPieceLabel(piece);
    const description = piece === "base" ? "Socle Annona : commande, production, préparation, tournées à la main, livreur, factures." : PLAN_OPTION_INFO[piece].description;
    let product: Stripe.Product | null = null;
    try {
      product = await stripe.products.retrieve(id);
    } catch (error) {
      if (!(error instanceof Stripe.errors.StripeInvalidRequestError) || error.statusCode !== 404) throw error;
    }
    if (!product) {
      product = await stripe.products.create({ id, name, description, metadata: { annona: piece } });
      report.push(`produit créé : ${id}`);
    } else if (product.name !== name || product.description !== description || !product.active) {
      product = await stripe.products.update(id, { name, description, active: true });
      report.push(`produit mis à jour : ${id}`);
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
      const price = await stripe.prices.create({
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
      report.push(`prix ${current ? "remplacé" : "créé"} : ${lookupKey} = ${amount / 100} €/mois (${price.id})`);
    }
  }

  const rates = await stripe.taxRates.list({ active: true, limit: 100 });
  if (SUBSCRIPTION_VAT_REGIME === "standard" && !rates.data.some((rate) => rate.metadata?.annona === STRIPE_VAT_RATE_KEY)) {
    const rate = await stripe.taxRates.create({
      display_name: "TVA",
      description: "TVA française 20 %",
      percentage: 20,
      inclusive: false,
      country: "FR",
      jurisdiction: "FR",
      tax_type: "vat",
      metadata: { annona: STRIPE_VAT_RATE_KEY },
    });
    report.push(`taux de TVA créé : 20 % (${rate.id})`);
  }

  const portals = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const portalFeatures: Stripe.BillingPortal.ConfigurationCreateParams.Features = {
    payment_method_update: { enabled: true },
    invoice_history: { enabled: true },
    customer_update: { enabled: true, allowed_updates: ["address", "tax_id", "email", "name"] },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
  };
  const existing = portals.data.find((portal) => portal.metadata?.annona === STRIPE_PORTAL_KEY);
  const business_profile = { headline: "Annona : votre abonnement" };
  if (existing) await stripe.billingPortal.configurations.update(existing.id, { features: portalFeatures, business_profile });
  else {
    const portal = await stripe.billingPortal.configurations.create({ features: portalFeatures, business_profile, metadata: { annona: STRIPE_PORTAL_KEY } });
    report.push(`portail client configuré (${portal.id})`);
  }

  console.log(report.length ? report.join("\n") : "Catalogue déjà à jour : rien à créer.");
}

main().catch((error) => {
  console.error("Échec de la synchronisation du catalogue Stripe :", error instanceof Error ? error.message : error);
  process.exit(1);
});
