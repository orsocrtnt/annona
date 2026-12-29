/**
 * VITRINE-1 : contenu de la journée interactive du site vitrine (accueil public « / »).
 * Exemples fictifs, un par métier (vocabulaire universel, docs/VOCABULAIRE.md). Aucune donnée réelle.
 */

export type VitrineTradeKey = "boulangerie" | "glacier" | "boucherie" | "boissons";

export type VitrineProduct = {
  /** Nom affiché. */
  n: string;
  /** Unité affichée. */
  u: string;
  /** Total des autres clients, ajouté à la commande du visiteur à l'étape « Production ». */
  base: number;
  /** Quantité de départ du visiteur. */
  q: number;
  /** Pas des boutons + et −. */
  step: number;
};

export type VitrineTrade = { label: string; client: string; others: [string, string, string]; products: VitrineProduct[] };

export const VITRINE_TRADES: Record<VitrineTradeKey, VitrineTrade> = {
  boulangerie: {
    label: "du pain",
    client: "Café du Port",
    others: ["Hôtel des Tilleuls", "Le Comptoir", "Brasserie Lumière"],
    products: [
      { n: "Baguette tradition", u: "pièces", base: 412, q: 40, step: 5 },
      { n: "Pain de campagne 800 g", u: "pièces", base: 96, q: 6, step: 1 },
      { n: "Croissant", u: "pièces", base: 638, q: 24, step: 6 },
      { n: "Pain au chocolat", u: "pièces", base: 520, q: 18, step: 6 },
    ],
  },
  glacier: {
    label: "de la glace",
    client: "Plage des Mouettes",
    others: ["Restaurant Sauveur", "Hôtel des Tilleuls", "Le Kiosque"],
    products: [
      { n: "Sorbet citron, bac 2,5 L", u: "bacs", base: 64, q: 3, step: 1 },
      { n: "Glace vanille, bac 2,5 L", u: "bacs", base: 88, q: 4, step: 1 },
      { n: "Glace chocolat, bac 2,5 L", u: "bacs", base: 71, q: 2, step: 1 },
      { n: "Cornets, carton de 100", u: "cartons", base: 22, q: 1, step: 1 },
    ],
  },
  boucherie: {
    label: "de la viande",
    client: "Bistrot Marcel",
    others: ["Cantine Jaurès", "Le Relais", "Restaurant Sauveur"],
    products: [
      { n: "Entrecôte", u: "kg", base: 74, q: 6, step: 1 },
      { n: "Haché 15 %", u: "kg", base: 132, q: 10, step: 1 },
      { n: "Saucisse de Toulouse", u: "kg", base: 58, q: 4, step: 1 },
      { n: "Poulet fermier", u: "pièces", base: 86, q: 8, step: 1 },
    ],
  },
  boissons: {
    label: "des boissons",
    client: "Bar de la Gare",
    others: ["Le Comptoir", "Brasserie Lumière", "Hôtel des Tilleuls"],
    products: [
      { n: "Eau gazeuse, caisse de 24", u: "caisses", base: 118, q: 6, step: 1 },
      { n: "Jus d'orange 1 L, caisse de 6", u: "caisses", base: 64, q: 3, step: 1 },
      { n: "Bière blonde, fût 20 L", u: "fûts", base: 37, q: 2, step: 1 },
      { n: "Cola, caisse de 24", u: "caisses", base: 92, q: 4, step: 1 },
    ],
  },
};

export const VITRINE_TRADE_KEYS = Object.keys(VITRINE_TRADES) as VitrineTradeKey[];

export type VitrineStep = { t: string; day: string; label: string; role: string; title: string; desc: string; tryText: string };

export const VITRINE_STEPS: VitrineStep[] = [
  { t: "15:30", day: "mardi", label: "Commande", role: "Le client", title: "Le client passe sa commande",
    desc: "Depuis son téléphone, en quelques secondes. Il garde la main sur ses quantités jusqu'à l'heure limite.",
    tryText: "Changez les quantités : elles vous suivront jusqu'à la livraison." },
  { t: "17:00", day: "mardi", label: "Heure limite", role: "Le client", title: "Les commandes de demain sont closes",
    desc: "Plus d'appel de dernière minute noté sur un coin de carnet. Ce qui est commandé est ce qui sera produit.", tryText: "" },
  { t: "17:05", day: "mardi", label: "Production", role: "La production", title: "La production reçoit le total",
    desc: "Toutes les commandes additionnées, produit par produit. On produit la quantité exacte, sans invendus de précaution.",
    tryText: "Votre commande est surlignée dans le total." },
  { t: "04:30", day: "mercredi", label: "Préparation", role: "La production", title: "Chaque client a sa caisse",
    desc: "La préparation est rangée par client. On coche au fur et à mesure, rien ne part incomplet.",
    tryText: "Touchez une caisse pour la marquer prête." },
  { t: "05:30", day: "mercredi", label: "Tournée", role: "Le livreur", title: "La tournée est déjà calculée",
    desc: "Le livreur ouvre son téléphone et suit les arrêts dans l'ordre. Il voit où déposer chaque caisse.", tryText: "" },
  { t: "07:00", day: "mercredi", label: "Livré", role: "Le gérant", title: "Tout est livré, tout est suivi",
    desc: "Le gérant voit chaque livraison au moment où elle arrive. Les factures se préparent par période, sans ressaisie.", tryText: "" },
];

/** Ciel : le soleil descend jusqu'au coucher (17:05), passe sous l'horizon la nuit (04:30), puis remonte. */
export const VITRINE_SKY = {
  layers: [
    "linear-gradient(180deg, #bfdcf2 0%, #e4f0f8 55%, #fdf6dc 100%)",
    "linear-gradient(180deg, #9cc3e6 0%, #f6d29b 60%, #fdbf6f 100%)",
    "linear-gradient(180deg, #4b4a8f 0%, #b9668e 45%, #f08a5d 78%, #fbc78d 100%)",
    "linear-gradient(180deg, #0b1029 0%, #18214a 60%, #2a3366 100%)",
    "linear-gradient(180deg, #2e3570 0%, #8d6fa8 45%, #ec9aa2 75%, #fcd2a4 100%)",
    "linear-gradient(180deg, #a9d2f0 0%, #dcecf7 55%, #fff1cf 100%)",
  ],
  sunTop: ["14%", "37%", "70%", "110%", "58%", "12%"],
  sunColor: ["#FFD60A", "#FFC23D", "#FF8A3D", "#FF7A3D", "#FF9F6B", "#FFD60A"],
  sunGlow: [
    "0 0 48px 10px rgba(255,214,10,.45)",
    "0 0 56px 14px rgba(255,170,40,.5)",
    "0 0 70px 22px rgba(255,110,60,.55)",
    "0 0 0 0 rgba(255,110,60,0)",
    "0 0 60px 18px rgba(255,140,120,.5)",
    "0 0 48px 10px rgba(255,214,10,.45)",
  ],
  stars: [0, 0, 0, 1, 0.35, 0],
} as const;

export const VITRINE_STARS: Array<{ left: string; top: string; small?: boolean }> = [
  { left: "12%", top: "22%" }, { left: "27%", top: "48%", small: true }, { left: "41%", top: "16%", small: true },
  { left: "56%", top: "36%" }, { left: "68%", top: "12%", small: true }, { left: "79%", top: "44%", small: true },
  { left: "90%", top: "20%" },
];

export type VitrineLine = { p: VitrineProduct; q: number };

/** Quantités de départ du visiteur pour un métier. */
export function initialQuantities(trade: VitrineTradeKey): number[] {
  return VITRINE_TRADES[trade].products.map((p) => p.q);
}

/** Change une quantité d'un pas, bornée entre 0 et 999. */
export function stepQuantity(quantities: number[], trade: VitrineTradeKey, index: number, direction: 1 | -1): number[] {
  const product = VITRINE_TRADES[trade].products[index];
  if (!product) return quantities;
  return quantities.map((q, i) => (i === index ? Math.max(0, Math.min(999, q + direction * product.step)) : q));
}

/** Lignes commandées par le visiteur (les quantités nulles disparaissent). */
export function orderLines(trade: VitrineTradeKey, quantities: number[]): VitrineLine[] {
  return VITRINE_TRADES[trade].products.map((p, i) => ({ p, q: quantities[i] ?? 0 })).filter((l) => l.q > 0);
}

/** Commande fictive d'un des trois autres clients (k = 0, 1 ou 2). */
export function othersOrder(trade: VitrineTradeKey, k: number): VitrineLine[] {
  const factor = [0.5, 1.5, 0.75][k] ?? 1;
  return VITRINE_TRADES[trade].products.map((p, i) => ({ p, q: Math.max(1, Math.round(p.q * factor + i)) }));
}

/** Étape suivante ; après la dernière, la journée recommence. */
export function nextStep(step: number): number {
  return step >= VITRINE_STEPS.length - 1 ? 0 : step + 1;
}

export function clampStep(step: number): number {
  return Math.max(0, Math.min(VITRINE_STEPS.length - 1, step));
}

export const formatQuantity = (n: number) => n.toLocaleString("fr-FR");
