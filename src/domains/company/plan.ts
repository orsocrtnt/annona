/**
 * STRIPE-1 (PLA-04, PLA-05) — offre d'un fournisseur : palier, options payantes et abonnement.
 *
 * Source unique de la grille tarifaire (« Annona - Grille tarifaire », 18 décembre 2026, € par mois ; TVA : `subscription-vat.ts`) :
 * la vitrine, l'écran Abonnement, le super-administrateur et Stripe lisent ce module ; aucun prix n'est écrit
 * ailleurs. Les coûts et les marges de la grille sont internes : ils ne figurent pas ici et ne doivent jamais
 * apparaître sur le site.
 *
 * L'offre vit dans `Company.settings.plan` (pas de migration) : `{ tier, options, billing }`. Sans offre
 * enregistrée (fournisseurs existants, démo, comptes de test), toutes les options sont actives.
 *
 * Module sans dépendance serveur : lu aussi par le navigateur (menu, écrans grisés, vitrine).
 */
import { z } from "zod";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";

export const PLAN_TIERS = ["start", "growth", "established"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export const PLAN_OPTION_KEYS = ["autoRounds", "liveTracking", "customerNotices", "einvoicing", "paymentReminders", "shops"] as const;
export type PlanOptionKey = (typeof PLAN_OPTION_KEYS)[number];

/** Morceau facturé : le socle (obligatoire) ou une option. */
export type PlanPiece = "base" | PlanOptionKey;

export interface PlanTierInfo {
  label: string;
  /** Nombre maximal de clients livrés par jour du palier. */
  maxClientsPerDay: number;
}

export const PLAN_TIER_INFO: Record<PlanTier, PlanTierInfo> = {
  start: { label: "Départ", maxClientsPerDay: 100 },
  growth: { label: "Croissance", maxClientsPerDay: 200 },
  established: { label: "Établi", maxClientsPerDay: 300 },
};

/** Prix mensuels en euros, par morceau et par palier (grille du 18 décembre 2026). */
export const PLAN_PRICES: Record<PlanPiece, Record<PlanTier, number>> = {
  base: { start: 79, growth: 149, established: 219 },
  autoRounds: { start: 19, growth: 29, established: 39 },
  liveTracking: { start: 39, growth: 69, established: 99 },
  customerNotices: { start: 29, growth: 49, established: 79 },
  einvoicing: { start: 59, growth: 129, established: 189 },
  paymentReminders: { start: 9, growth: 9, established: 9 },
  shops: { start: 9, growth: 19, established: 29 },
};

/** Au-delà du dernier palier : prix par client livré en plus, ou sur devis (pas de paiement en ligne). */
export const PLAN_BEYOND_PRICE_PER_CLIENT = 2;
export const PLAN_MAX_ONLINE_CLIENTS_PER_DAY = PLAN_TIER_INFO.established.maxClientsPerDay;

/** Mise en service (import du catalogue et des clients, formation), offerte avec un engagement d'un an. */
export const PLAN_ONBOARDING_FEE = { min: 490, max: 990 } as const;

export interface PlanOptionInfo {
  label: string;
  /** Ce que l'option apporte, dans le vocabulaire du client (`docs/VOCABULAIRE.md`). */
  description: string;
  /** `false` : l'option existe dans l'offre mais ne s'achète pas encore (« bientôt disponible »). */
  available: boolean;
}

export const PLAN_OPTION_INFO: Record<PlanOptionKey, PlanOptionInfo> = {
  autoRounds: {
    label: "Tournées automatiques",
    description: "Les tournées et l'ordre des arrêts se calculent seuls, répartis entre vos livreurs avec de vrais temps de trajet, et « Recalculer l'ordre » en un clic.",
    available: true,
  },
  liveTracking: {
    label: "Suivi en direct",
    description: "La position de vos livreurs sur la carte et l'heure d'arrivée estimée de chaque livraison.",
    available: true,
  },
  customerNotices: {
    label: "Avis aux clients",
    description: "Vos clients reçoivent un rappel avant l'heure limite de commande et un avis quand le livreur arrive.",
    available: true,
  },
  einvoicing: {
    label: "Facture électronique transmise",
    description: "Vos factures envoyées automatiquement à la plateforme agréée, obligatoire pour les PME au 1er septembre 2027.",
    available: false,
  },
  paymentReminders: {
    label: "Relances de paiement",
    description: "Les factures impayées relancées par e-mail.",
    available: true,
  },
  shops: {
    label: "Points de vente et stock",
    description: "Envois vers vos points de vente, réception du matin, clôture du soir, stock et commandes sur mesure.",
    available: true,
  },
};

/** Ce que contient toujours le socle (affiché sur la vitrine et l'écran Abonnement). */
export const PLAN_BASE_FEATURES = [
  "Commande en ligne par vos clients : catalogue, panier, commandes récurrentes, heure limite",
  "Total à produire, produit par produit",
  "Préparation rangée par client",
  "Tournées faites à la main : arrêts choisis et ordre déplacé par le gérant",
  "Application livreur : arrêts dans l'ordre, « livré » d'un geste, incidents avec photo, hors ligne",
  "Factures par période en PDF et fichier Factur-X à télécharger",
  "E-mail de confirmation de commande et notifications dans l'application",
  "Promotions et prix par client",
] as const;

export type PlanOptions = Record<PlanOptionKey, boolean>;

export const PLAN_BILLING_SOURCES = ["default", "manual", "stripe"] as const;

/** Compte Stripe d'où viennent les identifiants : celui de test ou le compte réel d'Annona. */
export const BILLING_MODES = ["test", "live"] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

const planBillingSchema = z.object({
  /** `default` : aucune offre enregistrée ; `manual` : réglée par le super-administrateur ; `stripe` : abonnement payé. */
  source: z.enum(PLAN_BILLING_SOURCES).default("default"),
  /** Mode des identifiants Stripe ci-dessous ; absent (offres d'avant le passage en réel) : test. */
  mode: z.enum(BILLING_MODES).optional(),
  stripeCustomerId: z.string().max(255).nullable().optional(),
  stripeSubscriptionId: z.string().max(255).nullable().optional(),
  /** Statut Stripe de l'abonnement (`active`, `past_due`, `canceled`…). */
  subscriptionStatus: z.string().max(40).nullable().optional(),
  currentPeriodEnd: z.string().max(40).nullable().optional(),
  /** Premier échec de paiement non régularisé (ISO) : départ du délai de grâce. */
  paymentFailedAt: z.string().max(40).nullable().optional(),
  /** Fin de l'abonnement (ISO), résilié ou impayé pour de bon : lecture seule jusqu'au prochain paiement réussi. */
  endedAt: z.string().max(40).nullable().optional(),
  /** Prélèvement SEPA accepté mais pas encore encaissé (ISO) : « Prélèvement en cours ». */
  paymentPendingAt: z.string().max(40).nullable().optional(),
  /** Premier paiement refusé (ISO), jusqu'au prochain paiement réussi : plus d'accès ouvert avant l'encaissement. */
  firstPaymentFailedAt: z.string().max(40).nullable().optional(),
  /** Accès ouvert avant l'encaissement : ce qu'il faut remettre si ce premier prélèvement échoue. */
  beforeFirstPayment: z
    .object({
      status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED", "TRIAL"]),
      tier: z.enum(PLAN_TIERS),
      options: z.record(z.string(), z.boolean()),
      source: z.enum(PLAN_BILLING_SOURCES),
      endedAt: z.string().max(40).nullable(),
    })
    .nullable()
    .optional(),
  /** Heure de la dernière lecture de l'abonnement chez Stripe : une lecture plus ancienne ne l'écrase pas. */
  stripeReadAt: z.string().max(40).nullable().optional(),
  /** Ancien ordre des événements (avant décembre 2026) : gardé pour lire les offres déjà enregistrées. */
  lastEventCreated: z.number().int().nonnegative().nullable().optional(),
  /** Derniers événements traités (idempotence du webhook). */
  processedEventIds: z.array(z.string().max(255)).max(50).optional(),
  updatedAt: z.string().max(40).nullable().optional(),
});
export type PlanBilling = z.infer<typeof planBillingSchema>;

const optionsSchema = z.object(
  Object.fromEntries(PLAN_OPTION_KEYS.map((key) => [key, z.boolean()])) as Record<PlanOptionKey, z.ZodBoolean>
);

/** Forme de `Company.settings.plan`, validée à l'écriture comme à la lecture. */
export const companyPlanSchema = z.object({
  tier: z.enum(PLAN_TIERS),
  options: optionsSchema,
  billing: planBillingSchema.default({ source: "default" }),
});
export type CompanyPlan = z.infer<typeof companyPlanSchema>;

export function allOptions(value: boolean): PlanOptions {
  return Object.fromEntries(PLAN_OPTION_KEYS.map((key) => [key, value])) as PlanOptions;
}

/** Sans offre enregistrée : toutes les options actives (aucune régression pour qui n'a pas d'abonnement). */
export const DEFAULT_COMPANY_PLAN: CompanyPlan = Object.freeze({
  tier: "start",
  options: Object.freeze(allOptions(true)) as PlanOptions,
  billing: Object.freeze({ source: "default" }) as PlanBilling,
}) as CompanyPlan;

function settingsRecord(settings: unknown): Record<string, unknown> {
  return settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {};
}

/** Offre lue dans les réglages ; absente ou mal formée, l'offre par défaut (tout actif). */
export function readCompanyPlan(settings: unknown): CompanyPlan {
  const raw = settingsRecord(settings).plan;
  if (raw === undefined || raw === null) return DEFAULT_COMPANY_PLAN;
  const parsed = companyPlanSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_COMPANY_PLAN;
}

/** Ce dont `hasOption` a besoin : les réglages JSON de l'entreprise. */
export interface PlanSubject {
  settings?: unknown;
}

export function hasOption(company: PlanSubject | null | undefined, key: PlanOptionKey): boolean {
  return readCompanyPlan(company?.settings).options[key] === true;
}

export const OPTION_NOT_INCLUDED_CODE = "OPTION_NOT_INCLUDED";

export function optionNotIncludedMessage(key: PlanOptionKey): string {
  return `Option non incluse dans votre abonnement : ${PLAN_OPTION_INFO[key].label}.`;
}

/** Refus serveur (403) d'une fonction dont l'option n'est pas incluse (renvoyé tel quel par `withApiHandler`). */
export function assertOption(company: PlanSubject | null | undefined, key: PlanOptionKey): void {
  if (!hasOption(company, key)) {
    throw new DomainRuleError(403, optionNotIncludedMessage(key), OPTION_NOT_INCLUDED_CODE, { option: key });
  }
}

/** Statuts Stripe d'un abonnement qui n'existe plus : un nouveau paiement est possible. */
const CLOSED_SUBSCRIPTION_STATUSES = new Set(["canceled", "incomplete_expired"]);

/**
 * Identifiants et état de l'abonnement pour le mode demandé. Ceux de l'autre mode n'existent pas : un client de
 * test n'est jamais envoyé au compte réel, ni l'inverse. La source et la date de fin restent (lecture seule gardée).
 */
export function billingForMode(billing: PlanBilling, mode: BillingMode): PlanBilling {
  if ((billing.mode ?? "test") === mode) return billing;
  return {
    source: billing.source,
    endedAt: billing.endedAt ?? null,
    mode,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    subscriptionStatus: null,
    currentPeriodEnd: null,
    paymentFailedAt: null,
    paymentPendingAt: null,
    firstPaymentFailedAt: null,
    beforeFirstPayment: null,
    stripeReadAt: null,
    lastEventCreated: null,
    processedEventIds: [],
  };
}

/** Abonnement en cours (payé, en relance ou premier prélèvement en route) : pas de second paiement. */
export function hasOngoingSubscription(billing: PlanBilling): boolean {
  if (!billing.stripeSubscriptionId || CLOSED_SUBSCRIPTION_STATUSES.has(billing.subscriptionStatus ?? "")) return false;
  if (billing.paymentPendingAt) return true;
  // Premier paiement abandonné ou refusé, et rien en route : l'offre se reprend à zéro.
  return billing.subscriptionStatus !== "incomplete" && !billing.firstPaymentFailedAt;
}

/** D'où vient l'offre, en un mot, pour l'afficher sans se tromper (`test` : aucun vrai paiement). */
export type BillingLabel = "default" | "manual" | "ended" | "none" | "test" | "stripe";

export function billingLabel(billing: PlanBilling): BillingLabel {
  if (billing.source !== "stripe") return billing.source;
  if (billing.endedAt) return "ended";
  if (!billing.stripeSubscriptionId) return "none";
  return billing.mode === "live" ? "stripe" : "test";
}

/** Ce que voit le gérant de son offre (sans identifiants Stripe ni journal du webhook). */
export interface CompanyPlanView {
  tier: PlanTier;
  options: PlanOptions;
  source: PlanBilling["source"];
  /** D'où vient l'offre, abonnement de test distingué d'un vrai. */
  label: BillingLabel;
  subscriptionStatus: string | null;
  currentPeriodEnd: string | null;
  paymentFailedAt: string | null;
  /** Prélèvement SEPA en route (ISO). */
  paymentPendingAt: string | null;
  /** Premier paiement refusé (ISO) : offre à reprendre. */
  firstPaymentFailedAt: string | null;
  hasSubscription: boolean;
  /** Client connu de Stripe : son portail (factures, moyen de paiement) peut s'ouvrir. */
  hasPortal: boolean;
}

/** `mode` : celui du serveur ; `null` ou absent (Stripe non configuré), l'offre est montrée telle quelle. */
export function companyPlanView(plan: CompanyPlan, mode?: BillingMode | null): CompanyPlanView {
  // Abonnement réel vu par un serveur en mode test : montré, jamais effacé (le paiement y est fermé).
  const billing = mode && plan.billing.mode !== "live" ? billingForMode(plan.billing, mode) : plan.billing;
  return {
    tier: plan.tier,
    options: { ...plan.options },
    source: billing.source,
    label: billingLabel(billing),
    subscriptionStatus: billing.subscriptionStatus ?? null,
    currentPeriodEnd: billing.currentPeriodEnd ?? null,
    paymentFailedAt: billing.paymentFailedAt ?? null,
    paymentPendingAt: billing.paymentPendingAt ?? null,
    firstPaymentFailedAt: billing.firstPaymentFailedAt ?? null,
    // Un abonnement résilié ne compte plus : un nouveau paiement en ligne est proposé.
    hasSubscription: hasOngoingSubscription(billing),
    hasPortal: Boolean(billing.stripeCustomerId && billing.stripeSubscriptionId),
  };
}

export function isPlanTier(value: unknown): value is PlanTier {
  return typeof value === "string" && (PLAN_TIERS as readonly string[]).includes(value);
}

export function isPlanOptionKey(value: unknown): value is PlanOptionKey {
  return typeof value === "string" && (PLAN_OPTION_KEYS as readonly string[]).includes(value);
}

/** Options qu'on peut acheter en ligne aujourd'hui (la facture électronique transmise est « bientôt disponible »). */
export const PURCHASABLE_OPTION_KEYS: readonly PlanOptionKey[] = PLAN_OPTION_KEYS.filter((key) => PLAN_OPTION_INFO[key].available);

/** Palier qui couvre un nombre de clients livrés par jour ; `null` au-delà (sur devis). */
export function tierForClients(clientsPerDay: number): PlanTier | null {
  for (const tier of PLAN_TIERS) if (clientsPerDay <= PLAN_TIER_INFO[tier].maxClientsPerDay) return tier;
  return null;
}

function isOptionList(value: Partial<PlanOptions> | readonly PlanOptionKey[]): value is readonly PlanOptionKey[] {
  return Array.isArray(value);
}

/** Total mensuel : socle + options choisies. */
export function planMonthlyTotal(tier: PlanTier, options: Partial<PlanOptions> | readonly PlanOptionKey[]): number {
  const chosen: readonly PlanOptionKey[] = isOptionList(options) ? options : PLAN_OPTION_KEYS.filter((key) => options[key]);
  return [...new Set(chosen)].reduce((sum, key) => sum + PLAN_PRICES[key][tier], PLAN_PRICES.base[tier]);
}

/** « Tout compris » de la grille : socle et les six options. */
export function fullPlanTotal(tier: PlanTier): number {
  return planMonthlyTotal(tier, PLAN_OPTION_KEYS);
}

// ---------------------------------------------------------------------------
// Paramètres de la vitrine vers l'inscription (`/inscription?palier=…&options=…`)
// ---------------------------------------------------------------------------

export interface PlanChoice {
  tier: PlanTier;
  options: PlanOptionKey[];
}

export function planChoiceToSearch(choice: PlanChoice): string {
  const params = new URLSearchParams({ palier: choice.tier });
  if (choice.options.length > 0) params.set("options", choice.options.join(","));
  return params.toString();
}

/** Choix lu dans l'adresse ; options inconnues ou pas encore achetables ignorées. */
export function readPlanChoice(params: { get(name: string): string | null }): PlanChoice | null {
  const tier = params.get("palier");
  if (!isPlanTier(tier)) return null;
  const options = (params.get("options") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value): value is PlanOptionKey => isPlanOptionKey(value) && PLAN_OPTION_INFO[value].available);
  return { tier, options: [...new Set(options)] };
}

// ---------------------------------------------------------------------------
// Catalogue Stripe : une clé de recherche (`lookup_key`) par morceau et par palier
// ---------------------------------------------------------------------------

const STRIPE_LOOKUP_PREFIX = "annona";

export function stripeProductId(piece: PlanPiece): string {
  return `${STRIPE_LOOKUP_PREFIX}_${piece}`;
}

export function stripeLookupKey(piece: PlanPiece, tier: PlanTier): string {
  return `${STRIPE_LOOKUP_PREFIX}_${piece}_${tier}`;
}

export function parseStripeLookupKey(value: string | null | undefined): { piece: PlanPiece; tier: PlanTier } | null {
  if (!value) return null;
  const match = /^annona_([A-Za-z]+)_([a-z]+)$/.exec(value);
  if (!match) return null;
  const [, piece, tier] = match;
  if (!isPlanTier(tier)) return null;
  if (piece !== "base" && !isPlanOptionKey(piece)) return null;
  return { piece: piece as PlanPiece, tier };
}

export function planPieceLabel(piece: PlanPiece): string {
  return piece === "base" ? "Socle Annona" : PLAN_OPTION_INFO[piece].label;
}
