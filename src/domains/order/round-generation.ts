/**
 * Tournées calculées à l'heure limite (LOCK-1 : RG-08, RG-09, ADM-06), module pur.
 *
 * Une tournée correspond à un créneau (RG-08) : les commandes verrouillées d'un créneau sont
 * réparties en tournées par le calcul existant (`planRounds`, insertion au moindre coût en partant des
 * commerces les plus éloignés, puis 2-opt + Or-opt sur chaque tournée : DISPATCH-OPTIM), au départ du laboratoire. Aucune tournée n'a de livreur : l'attribution et l'édition relèvent de TOUR-1.
 *
 * Nombre de tournées : le moins possible ; à ce nombre, des tournées de taille voisine, une par secteur autour du
 * laboratoire, si elles tiennent le créneau et ne rallongent pas la route (DISPATCH-OPTIM).
 * Détail du nombre : on commence par ⌈commandes / ROUND_MAX_STOPS⌉ tournées et on en ajoute
 * une tant que des arrêts ne tiennent pas dans le créneau (10 essais au plus). Si le créneau reste
 * intenable, les tournées sont calculées sans contrainte d'horaire (tout le monde est livré, l'admin
 * verra les retards en TOUR-1). Un commerce sans coordonnées GPS passe en fin de dernière tournée.
 */
import { balanceRounds } from "@/lib/dispatch/round-balance";
import { evaluateRound, planRounds, type RoundDelivery, type RoundDriver, type RoundEvaluation, type RoundOptions } from "@/lib/dispatch/round-planner";
import type { GeoPoint } from "@/lib/dispatch/travel-time";

/**
 * Arrêts au plus par tournée. ACCES-1 (réponses métier de Théo, 13 novembre 2026) : un livreur fait une seule
 * tournée par créneau, de 60 à 70 arrêts en moyenne ; la limite doit être d'au moins 110.
 */
export const ROUND_MAX_STOPS = 110;
/** Temps passé à chaque arrêt (déchargement, remise). */
export const ROUND_STOP_SECONDS = 180;
/** Départ du laboratoire avant le début du créneau. */
export const ROUND_DEPARTURE_LEAD_MINUTES = 30;
/**
 * Durée maximale d'une tournée. 110 arrêts × 3 min font déjà 5 h 30 : à 5 h, la limite d'arrêts ne servait
 * à rien. 8 h couvre la plage du matin (5 h 30 – 12 h 30, plus le départ 30 min avant), ACCES-1.
 */
export const ROUND_MAX_DAY_SECONDS = 8 * 3600;
const EXTRA_ROUND_ATTEMPTS = 10;

export interface SlotRoundOrder {
  id: string;
  point: GeoPoint | null;
  /** Nom du commerce : ordre stable des commerces sans coordonnées. */
  label: string;
}

export interface SlotRoundInput {
  orders: SlotRoundOrder[];
  depot: GeoPoint | null;
  /** Début et fin du créneau (instants en millisecondes). */
  windowStart: number;
  windowEnd: number;
  travelSeconds: (from: GeoPoint, to: GeoPoint) => number;
}

export interface PlannedRound {
  /** Commandes dans l'ordre de livraison (arrêt 1 en premier). */
  orderIds: string[];
  /** Heure d'arrivée estimée de chaque arrêt, ou `null` (commerce sans coordonnées). */
  arrivals: Array<number | null>;
}

function drivers(count: number, depot: GeoPoint | null, readyAt: number, ids: ReadonlySet<string>): RoundDriver[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `r${String(index + 1).padStart(2, "0")}`,
    start: depot,
    readyAt,
    capacityKg: null,
    eligibleDeliveryIds: ids,
  }));
}

function routeSeconds(start: GeoPoint, stops: ReadonlyArray<{ deliveryId: string }>, pointOf: ReadonlyMap<string, GeoPoint>, travel: SlotRoundInput["travelSeconds"]) {
  let total = 0;
  let position = start;
  for (const stop of stops) {
    const point = pointOf.get(stop.deliveryId)!;
    total += travel(position, point);
    position = point;
  }
  return total;
}

/**
 * DISPATCH-OPTIM : même nombre de tournées, tailles voisines (`balanceRounds`). Gardé seulement si chaque tournée
 * tient le créneau, la limite d'arrêts et la durée, et si la route totale n'est pas plus longue ; sinon le calcul
 * par insertion reste.
 */
function balancedOrCurrent(
  current: Array<{ driverId: string; evaluation: RoundEvaluation }>,
  depot: GeoPoint,
  located: ReadonlyArray<SlotRoundOrder & { point: GeoPoint }>,
  windowed: RoundDelivery[],
  departure: number,
  ids: ReadonlySet<string>,
  options: RoundOptions
) {
  const pointOf = new Map(located.map((order) => [order.id, order.point]));
  const byId = new Map(windowed.map((delivery) => [delivery.id, delivery]));
  const groups = balanceRounds(depot, located.map((order) => order.point), current.length, options.travelSeconds);
  const fleet = drivers(groups.length, depot, departure, ids);
  const balanced = groups.map((group, index) => ({
    driverId: fleet[index]!.id,
    evaluation: evaluateRound(fleet[index]!, group.map((position) => ({ deliveryId: located[position]!.id, kind: "DROPOFF" as const })), byId, options),
  }));
  if (balanced.some((round) => round.evaluation.violations.length > 0)) return current;
  const seconds = (rounds: typeof current) => rounds.reduce((sum, round) => sum + routeSeconds(depot, round.evaluation.stops, pointOf, options.travelSeconds), 0);
  return seconds(balanced) <= seconds(current) ? balanced : current;
}

/** Tournées d'un créneau, dans l'ordre de leur première heure d'arrivée. */
export function planSlotRounds(input: SlotRoundInput): PlannedRound[] {
  const located = input.orders.filter((order): order is SlotRoundOrder & { point: GeoPoint } => order.point !== null);
  const unlocated = input.orders.filter((order) => order.point === null).sort((a, b) => a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id));
  const rounds: PlannedRound[] = [];

  if (located.length > 0) {
    const departure = input.windowStart - ROUND_DEPARTURE_LEAD_MINUTES * 60_000;
    const options: RoundOptions = {
      now: departure,
      stopSeconds: ROUND_STOP_SECONDS,
      maxDaySeconds: ROUND_MAX_DAY_SECONDS,
      maxDeliveries: ROUND_MAX_STOPS,
      travelSeconds: input.travelSeconds,
      // DISPATCH-OPTIM : même heure limite pour tout le créneau ; les plus éloignés du laboratoire d'abord.
      insertFrom: input.depot,
    };
    const ids = new Set(located.map((order) => order.id));
    const deliveries = (windowed: boolean): RoundDelivery[] =>
      located.map((order) => ({
        id: order.id,
        destination: order.point,
        pickup: null,
        weightKg: null,
        windowStart: windowed ? input.windowStart : null,
        windowEnd: windowed ? input.windowEnd : null,
        urgent: false,
      }));

    const minimum = Math.max(1, Math.ceil(located.length / ROUND_MAX_STOPS));
    const maximum = Math.min(located.length, minimum + EXTRA_ROUND_ATTEMPTS - 1);
    let plan: ReturnType<typeof planRounds> | null = null;
    for (let count = minimum; count <= maximum; count += 1) {
      const attempt = planRounds(deliveries(true), drivers(count, input.depot, departure, ids), options);
      if (attempt.unplanned.length === 0) {
        plan = attempt;
        break;
      }
    }
    // DISPATCH-OPTIM : à nombre de tournées égal, des tournées de taille voisine si elles tiennent le créneau.
    if (plan && plan.rounds.length >= 2 && input.depot) {
      plan = { ...plan, rounds: balancedOrCurrent(plan.rounds, input.depot, located, deliveries(true), departure, ids, options) };
    }
    // Créneau intenable : calcul sans horaire, avec le nombre minimal de tournées.
    plan ??= planRounds(deliveries(false), drivers(minimum, input.depot, departure, ids), options);

    for (const round of plan.rounds) {
      rounds.push({
        orderIds: round.evaluation.stops.map((stop) => stop.deliveryId),
        arrivals: round.evaluation.stops.map((stop) => stop.arrivalAt),
      });
    }
    // Restes éventuels (limite de durée) : en fin de la tournée la plus courte, sans heure estimée.
    for (const left of plan.unplanned) {
      if (rounds.length === 0) rounds.push({ orderIds: [], arrivals: [] });
      const shortest = rounds.reduce((best, round) => (round.orderIds.length < best.orderIds.length ? round : best));
      shortest.orderIds.push(left.deliveryId);
      shortest.arrivals.push(null);
    }
  }

  if (unlocated.length > 0) {
    if (rounds.length === 0) rounds.push({ orderIds: [], arrivals: [] });
    const last = rounds[rounds.length - 1]!;
    for (const order of unlocated) {
      last.orderIds.push(order.id);
      last.arrivals.push(null);
    }
  }

  return rounds
    .filter((round) => round.orderIds.length > 0)
    .sort((a, b) => (a.arrivals[0] ?? Number.POSITIVE_INFINITY) - (b.arrivals[0] ?? Number.POSITIVE_INFINITY));
}

/**
 * STRIPE-1 — sans l'option « Tournées automatiques » : une tournée par créneau (coupée à `ROUND_MAX_STOPS`
 * arrêts), sans calcul d'itinéraire ni heure estimée. Les clients livrés la dernière journée du créneau gardent
 * leur ordre (`rank`), les nouveaux suivent par nom ; le gérant déplace ensuite les arrêts à la main.
 */
export function planManualSlotRounds(orders: ReadonlyArray<{ id: string; label: string; rank: number | null }>): PlannedRound[] {
  const sorted = [...orders].sort(
    (a, b) =>
      (a.rank ?? Number.POSITIVE_INFINITY) - (b.rank ?? Number.POSITIVE_INFINITY) ||
      a.label.localeCompare(b.label, "fr") ||
      a.id.localeCompare(b.id)
  );
  const rounds: PlannedRound[] = [];
  for (let start = 0; start < sorted.length; start += ROUND_MAX_STOPS) {
    const chunk = sorted.slice(start, start + ROUND_MAX_STOPS);
    rounds.push({ orderIds: chunk.map((order) => order.id), arrivals: chunk.map(() => null) });
  }
  return rounds;
}

export interface RoundStopPoint {
  id: string;
  point: GeoPoint | null;
  label: string;
}

/**
 * TOUR-1 (ADM-06) : « Recalculer l'ordre » d'une seule tournée avec le même calcul (insertion au
 * moindre coût), au départ de `start` (laboratoire, ou dernier arrêt déjà livré). Sans contrainte de
 * créneau ni de durée : l'administrateur a choisi les arrêts, on ne fait que les ordonner. Les commerces
 * sans coordonnées restent en fin, par nom.
 */
export function orderRoundStops(input: {
  start: GeoPoint | null;
  stops: RoundStopPoint[];
  travelSeconds: (from: GeoPoint, to: GeoPoint) => number;
}): string[] {
  const located = input.stops.filter((stop): stop is RoundStopPoint & { point: GeoPoint } => stop.point !== null);
  const unlocated = input.stops
    .filter((stop) => stop.point === null)
    .sort((a, b) => a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id));
  if (located.length === 0) return unlocated.map((stop) => stop.id);
  const ids = new Set(located.map((stop) => stop.id));
  const plan = planRounds(
    located.map((stop) => ({ id: stop.id, destination: stop.point, pickup: null, weightKg: null, windowStart: null, windowEnd: null, urgent: false })),
    [{ id: "r01", start: input.start, readyAt: 0, capacityKg: null, eligibleDeliveryIds: ids }],
    {
      now: 0,
      stopSeconds: ROUND_STOP_SECONDS,
      maxDaySeconds: Number.MAX_SAFE_INTEGER,
      maxDeliveries: Number.MAX_SAFE_INTEGER,
      travelSeconds: input.travelSeconds,
      insertFrom: input.start,
    }
  );
  const ordered = plan.rounds[0]?.evaluation.stops.map((stop) => stop.deliveryId) ?? [];
  const placed = new Set(ordered);
  const left = located.filter((stop) => !placed.has(stop.id)).map((stop) => stop.id);
  return [...ordered, ...left, ...unlocated.map((stop) => stop.id)];
}
