/**
 * DEMO-1 — prêt des environnements de démo : une démo par visiteur, comme sur TutelLiv.
 *
 * Un visiteur reçoit un environnement libre (prêt, expiré ou abandonné), remis à l'heure du moment par
 * synchronisation (seules les lignes qui changent sont écrites, `syncDemoEnvironment`), et un jeton de prêt aléatoire
 * (cookie). Seule l'empreinte SHA-256 du jeton est gardée : le prêt d'un environnement
 * repris par un autre visiteur cesse aussitôt d'ouvrir ses comptes. Au plus DEMO_MAX_SLOTS environnements.
 *
 * Une démo est rendue quand le visiteur se déconnecte, à la fin de la journée (`demoLeaseExpiry`) ou quand le super
 * admin déconnecte tout le monde (`releaseAllDemoLeases`) ou la remet à neuf (`releaseDemoSlot`) ; comme sur TutelLiv,
 * elle est alors remise à neuf aussitôt, après la réponse (`recycleDemoEnvironments`), ou à défaut avant d'être prêtée
 * de nouveau. Une démo sans signe de vie depuis DEMO_IDLE_MS (`touchDemoLease`) peut être reprise par un visiteur.
 *
 * `preparedAt` d'un environnement libre : instant pour lequel sa démo a été écrite, tant que personne ne l'a utilisée
 * (la synchronisation la compare alors de mémoire, sans relire la base) ; `null` dès qu'un visiteur l'a eue.
 */
import { createHash, randomBytes } from "node:crypto";
import type { DemoPoolEnvironment } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { DEMO_PERSONAS, demoPersonaUserId, demoPoolPrefix } from "@/domains/demo/demo-scenario";
import { syncDemoEnvironment } from "@/domains/demo/demo-provision.service";
import {
  DEMO_IDLE_MS,
  DEMO_MAX_SLOTS,
  DEMO_PREPARING_STALE_MS,
  demoDayStart,
  demoLeaseExpiry,
  isDemoLeaseToken,
} from "@/lib/demo/demo-constants";

export class DemoPoolFullError extends Error {
  constructor() {
    super("Toutes les démos sont prises pour le moment.");
  }
}

export function hashDemoLeaseToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function demoCompanyIdForSlot(slot: number): string {
  return `${demoPoolPrefix(slot)}company`;
}

type LeaseFields = Pick<DemoPoolEnvironment, "state" | "leaseKeyHash" | "leaseExpiresAt">;

/** Le jeton ouvre-t-il cet environnement maintenant ? (prêté, non expiré, même empreinte). */
export function isDemoLeaseActive(env: LeaseFields | null, token: string | null | undefined, now = new Date()): boolean {
  if (!env || !isDemoLeaseToken(token)) return false;
  return (
    env.state === "LEASED" &&
    env.leaseExpiresAt !== null &&
    env.leaseExpiresAt.getTime() > now.getTime() &&
    env.leaseKeyHash === hashDemoLeaseToken(token)
  );
}

/** Garde des comptes de démo : l'environnement de `companyId` est-il prêté au porteur de ce jeton ? */
export async function hasActiveDemoLease(companyId: string, token: string | null | undefined, now = new Date()) {
  if (!isDemoLeaseToken(token)) return false;
  const env = await prisma.demoPoolEnvironment.findUnique({
    where: { companyId },
    select: { state: true, leaseKeyHash: true, leaseExpiresAt: true },
  });
  return isDemoLeaseActive(env, token, now);
}

/** Environnement prêté au porteur du jeton, s'il l'est encore. */
export async function findDemoLease(token: string | null | undefined, now = new Date()) {
  if (!isDemoLeaseToken(token)) return null;
  const env = await prisma.demoPoolEnvironment.findUnique({ where: { leaseKeyHash: hashDemoLeaseToken(token) } });
  return isDemoLeaseActive(env, token, now) ? env : null;
}

type Claimed = { id: string; slot: number; cleanAnchor: Date | null };

/**
 * lease : tout environnement libre (un visiteur attend). maintain : ceux qui ne sont pas encore du jour (cron de la
 * nuit). spare : seulement une démo que personne n'a eue depuis hier, rapide à remettre à l'heure (tâche de fond après
 * un prêt ou une sortie : une démo plus ancienne ou déjà utilisée attend le cron de la nuit).
 */
type ClaimMode = "lease" | "maintain" | "spare";

/**
 * Réserve un environnement libre (état PREPARING, prêt déjà posé s'il y a un visiteur) ; pour un visiteur, en ouvre
 * un s'il en manque. Le plus récemment écrit passe d'abord : c'est lui qui a le moins de lignes à changer.
 * `cleanAnchor` : instant pour lequel sa démo a été écrite, si personne ne l'a utilisée depuis.
 */
async function claimEnvironment(leaseKeyHash: string | null, now: Date, mode: ClaimMode = "lease"): Promise<Claimed | null> {
  const expires = leaseKeyHash ? demoLeaseExpiry(now) : null;
  const staleBefore = new Date(now.getTime() - DEMO_PREPARING_STALE_MS);
  const dayStart = demoDayStart(now);
  const yesterdayStart = demoDayStart(new Date(dayStart.getTime() - 1));
  const notToday = mode !== "lease";
  const cheapOnly = mode === "spare";
  // Comme TutelLiv : pour un visiteur seulement, une démo prêtée mais sans signe de vie depuis DEMO_IDLE_MS (onglet
  // fermé sans se déconnecter) peut être reprise, en dernier recours (après les libres), la plus ancienne d'abord.
  const forVisitor = mode === "lease";
  const idleBefore = new Date(now.getTime() - DEMO_IDLE_MS);
  const claimed = await prisma.$queryRaw<Array<{ id: string; slot: number; clean_anchor: Date | null }>>`
    WITH candidate AS (
      SELECT "id", CASE WHEN "state" = 'READY' THEN "prepared_at" END AS "clean_anchor"
      FROM "demo_pool_environments"
      WHERE "slot" <= ${DEMO_MAX_SLOTS} AND (
            "state" = 'READY'
         OR ("state" = 'LEASED' AND "lease_expires_at" < ${now})
         OR ("state" = 'PREPARING' AND "updated_at" < ${staleBefore})
         OR (${forVisitor} AND "state" = 'LEASED' AND "updated_at" < ${idleBefore}))
        AND NOT (${notToday} AND "state" = 'READY' AND "prepared_at" >= ${dayStart})
        AND (NOT ${cheapOnly} OR ("state" = 'READY' AND "prepared_at" >= ${yesterdayStart}))
      ORDER BY CASE WHEN "state" = 'READY' THEN 0 WHEN "state" = 'LEASED' AND "lease_expires_at" >= ${now} THEN 2 ELSE 1 END,
        CASE WHEN "state" = 'READY' THEN "prepared_at" END DESC NULLS LAST, "updated_at", "slot"
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "demo_pool_environments" AS e
    SET "state" = 'PREPARING', "prepared_at" = NULL, "lease_key_hash" = ${leaseKeyHash},
        "leased_at" = ${leaseKeyHash ? now : null}, "lease_expires_at" = ${expires}, "last_error" = NULL, "updated_at" = ${now}
    FROM candidate
    WHERE e."id" = candidate."id"
    RETURNING e."id", e."slot", candidate."clean_anchor"`;
  if (claimed[0]) return { id: claimed[0].id, slot: claimed[0].slot, cleanAnchor: claimed[0].clean_anchor };
  if (mode !== "lease") return null;

  // Aucun environnement libre pour un visiteur : on en ouvre un nouveau (le numéro unique départage deux visiteurs).
  for (let attempt = 0; attempt < 3; attempt++) {
    const last = await prisma.demoPoolEnvironment.aggregate({ _max: { slot: true } });
    const slot = (last._max.slot ?? 0) + 1;
    if (slot > DEMO_MAX_SLOTS) throw new DemoPoolFullError();
    try {
      const created = await prisma.demoPoolEnvironment.create({
        data: {
          slot,
          companyId: demoCompanyIdForSlot(slot),
          state: "PREPARING",
          leaseKeyHash,
          leasedAt: leaseKeyHash ? now : null,
          leaseExpiresAt: expires,
        },
        select: { id: true, slot: true },
      });
      return { ...created, cleanAnchor: null };
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
    }
  }
  throw new DemoPoolFullError();
}

/** Vrai si l'environnement a le compte de chaque espace à essayer (`DEMO_PERSONAS`). */
async function hasEveryPersona(slot: number): Promise<boolean> {
  const ids = DEMO_PERSONAS.map((persona) => demoPersonaUserId(slot, persona));
  return (await prisma.user.count({ where: { id: { in: ids } } })) === ids.length;
}

/**
 * Démo déjà prêtée au visiteur, mais écrite par une version précédente (espaces ajoutés depuis, comme le pâtissier et
 * la vente le 24 novembre 2026) : remise à jour sur place, le prêt est gardé.
 */
export async function refreshOutdatedDemoLease(env: { slot: number }, now = new Date()) {
  if (await hasEveryPersona(env.slot)) return false;
  await syncDemoEnvironment(env.slot, now);
  return true;
}

/**
 * Échec d'une remise à l'heure : environnement libéré pour un autre essai, erreur gardée pour le suivi. Toute écriture
 * de la démo se fait dans une seule transaction, annulée en cas d'échec : une démo intacte le reste (`cleanAnchor`).
 */
async function releaseAfterError(env: Claimed, error: unknown) {
  await prisma.demoPoolEnvironment
    .update({
      where: { id: env.id },
      data: {
        state: "READY",
        preparedAt: env.cleanAnchor,
        leaseKeyHash: null,
        leasedAt: null,
        leaseExpiresAt: null,
        lastError: String(error).slice(0, 500),
      },
    })
    .catch(() => undefined);
}

/** Remet un environnement réservé à l'heure de `now` puis le range en réserve, à jour du jour. */
async function prepareClaimed(env: Claimed, now: Date) {
  try {
    const result = await syncDemoEnvironment(env.slot, now, env.cleanAnchor);
    await prisma.demoPoolEnvironment.update({
      where: { id: env.id },
      data: { state: "READY", preparedAt: now, leaseKeyHash: null, leasedAt: null, leaseExpiresAt: null },
    });
    return { slot: env.slot, ...result };
  } catch (error) {
    await releaseAfterError(env, error);
    throw error;
  }
}

/**
 * Prépare une démo de réserve (après un prêt ou une sortie, en tâche de fond) : le prochain visiteur n'aura que
 * quelques lignes à remettre à l'heure. Rien à faire si une réserve du jour existe déjà.
 */
export async function prepareSpareDemoEnvironment(now = new Date()) {
  const ready = await prisma.demoPoolEnvironment.count({
    where: { slot: { lte: DEMO_MAX_SLOTS }, state: "READY", preparedAt: { gte: demoDayStart(now) } },
  });
  if (ready > 0) return null;
  const env = await claimEnvironment(null, now, "spare");
  return env ? prepareClaimed(env, now) : null;
}

/**
 * Entretien quotidien (cron de la nuit) : chaque démo libre qui n'est pas encore du jour est remise à l'heure, la
 * plus récente d'abord, dans la limite de `budgetMs`. Une démo en échec n'arrête pas les autres (elle sera reprise la
 * nuit suivante, ou au prochain prêt). Les visiteurs de la journée n'ont plus qu'à avancer l'heure.
 */
export async function maintainDemoPool(now = new Date(), budgetMs = 40_000) {
  const started = Date.now();
  const done: Array<{ slot: number; mode?: string; ms?: number; error?: string }> = [];
  const tried = new Set<number>();
  while (Date.now() - started < budgetMs) {
    const env = await claimEnvironment(null, now, "maintain");
    if (!env) break;
    if (tried.has(env.slot)) {
      // Déjà essayée cette nuit (échec) : rendue telle quelle, l'entretien s'arrête.
      await prisma.demoPoolEnvironment.update({ where: { id: env.id }, data: { state: "READY" } });
      break;
    }
    tried.add(env.slot);
    try {
      const result = await prepareClaimed(env, now);
      done.push({ slot: result.slot, mode: result.mode, ms: result.ms });
    } catch (error) {
      console.error("[demo] démo non remise au jour", { slot: env.slot, error });
      done.push({ slot: env.slot, error: String(error).slice(0, 200) });
    }
  }
  return done;
}

/**
 * Prête un environnement au visiteur : le plus récemment écrit, remis à l'heure du moment (seules les lignes qui
 * changent sont écrites). Renvoie le jeton à poser en cookie (jamais conservé en clair).
 */
export async function leaseDemoEnvironment(now = new Date()) {
  const token = randomBytes(32).toString("hex");
  const leaseKeyHash = hashDemoLeaseToken(token);
  const env = (await claimEnvironment(leaseKeyHash, now, "lease"))!;
  try {
    const { companyId, ms, mode } = await syncDemoEnvironment(env.slot, now, env.cleanAnchor);
    const leased = await prisma.demoPoolEnvironment.update({
      where: { id: env.id },
      // `preparedAt` reste vide : une démo prêtée n'est plus connue sans relecture.
      data: { state: "LEASED" },
      select: { slot: true, leaseExpiresAt: true },
    });
    return { token, companyId, slot: leased.slot, expiresAt: leased.leaseExpiresAt!, ms, mode };
  } catch (error) {
    // Libéré pour un autre essai ; l'erreur est gardée pour le suivi (jamais montrée au visiteur).
    await releaseAfterError(env, error);
    throw error;
  }
}

/** Environnement rendu : `preparedAt` effacé, car un environnement déjà utilisé n'est jamais une réserve fraîche. */
const RELEASED = { state: "READY", preparedAt: null, leaseKeyHash: null, leasedAt: null, leaseExpiresAt: null } as const;

/**
 * Signe de vie d'une démo ouverte et visible (chaque minute, comme TutelLiv) : `updatedAt` avancé. Faux quand le prêt
 * n'existe plus (rendu, expiré ou repris par un autre visiteur après DEMO_IDLE_MS sans signe de vie).
 */
export async function touchDemoLease(token: string | null | undefined, now = new Date()): Promise<boolean> {
  if (!isDemoLeaseToken(token)) return false;
  const result = await prisma.demoPoolEnvironment.updateMany({
    where: { leaseKeyHash: hashDemoLeaseToken(token), state: "LEASED", leaseExpiresAt: { gt: now } },
    data: { updatedAt: now },
  });
  return result.count === 1;
}

/**
 * « Quitter la démo » ou déconnexion : l'environnement redevient libre. Renvoie son numéro, à remettre à neuf tout de
 * suite après la réponse (`recycleDemoEnvironments`, comme TutelLiv) ; à défaut il l'est avant le prêt suivant.
 */
export async function releaseDemoLease(token: string | null | undefined): Promise<number | null> {
  if (!isDemoLeaseToken(token)) return null;
  const leaseKeyHash = hashDemoLeaseToken(token);
  const env = await prisma.demoPoolEnvironment.findUnique({ where: { leaseKeyHash }, select: { id: true, slot: true } });
  if (!env) return null;
  const result = await prisma.demoPoolEnvironment.updateMany({ where: { id: env.id, leaseKeyHash }, data: RELEASED });
  return result.count === 1 ? env.slot : null;
}

/**
 * Remet à neuf, l'une après l'autre, les démos rendues de `slots` (relues en base, ajouts des visiteurs effacés) : le
 * visiteur suivant n'attend plus que la remise à l'heure. Une démo n'est prise que si elle est libre et déjà utilisée
 * (une autre tâche ou un visiteur ne l'a pas prise entre-temps). Après `budgetMs`, les suivantes attendent le prêt
 * suivant ou le cron de la nuit (une remise à neuf peut prendre jusqu'à 45 s sur la base gratuite).
 */
export async function recycleDemoEnvironments(slots: number[], now = new Date(), budgetMs = 15_000) {
  const started = Date.now();
  const done: Array<{ slot: number; ms?: number; error?: string }> = [];
  for (const slot of slots) {
    if (Date.now() - started > budgetMs) break;
    const taken = await prisma.demoPoolEnvironment.updateMany({
      where: { slot, state: "READY", preparedAt: null },
      data: { state: "PREPARING", lastError: null, updatedAt: now },
    });
    if (taken.count !== 1) continue;
    const env = await prisma.demoPoolEnvironment.findUnique({ where: { slot }, select: { id: true, slot: true } });
    if (!env) continue;
    try {
      const result = await prepareClaimed({ ...env, cleanAnchor: null }, now);
      done.push({ slot, ms: result.ms });
    } catch (error) {
      console.error("[demo] démo non remise à neuf", { slot, error });
      done.push({ slot, error: String(error).slice(0, 200) });
    }
  }
  return done;
}

/** Démos libres déjà utilisées (à remettre à neuf), dans l'ordre des numéros. */
async function usedDemoSlots(): Promise<number[]> {
  const rows = await prisma.demoPoolEnvironment.findMany({
    where: { slot: { lte: DEMO_MAX_SLOTS }, state: "READY", preparedAt: null },
    select: { slot: true },
    orderBy: { slot: "asc" },
  });
  return rows.map((row) => row.slot);
}

/**
 * « Tout déconnecter » (super admin) : tous les prêts sont rendus d'un coup ; les comptes de démo ouverts cessent
 * aussitôt de s'ouvrir (garde du prêt). Une préparation en cours n'est pas touchée : elle se termine, ou est
 * reprise après DEMO_PREPARING_STALE_MS. Renvoie le nombre de visiteurs déconnectés et les démos à remettre à neuf.
 */
export async function releaseAllDemoLeases(now = new Date()) {
  const [disconnected] = await prisma.$transaction([
    prisma.demoPoolEnvironment.count({ where: { state: "LEASED", leaseExpiresAt: { gt: now } } }),
    prisma.demoPoolEnvironment.updateMany({ where: { state: "LEASED" }, data: RELEASED }),
  ]);
  return { disconnected, slots: await usedDemoSlots() };
}

/**
 * « Remettre à neuf » une démo (super admin) : son visiteur éventuel est déconnecté, la démo est rendue pour être
 * remise à neuf. `null` si elle est en préparation en ce moment (ou n'existe pas encore).
 */
export async function releaseDemoSlot(slot: number, now = new Date()) {
  const env = await prisma.demoPoolEnvironment.findUnique({
    where: { slot },
    select: { state: true, leaseExpiresAt: true, updatedAt: true },
  });
  if (!env || demoEnvironmentStatus({ ...env, preparedAt: null }, now) === "PREPARING") return null;
  const result = await prisma.demoPoolEnvironment.updateMany({
    where: { slot, state: env.state, updatedAt: env.updatedAt },
    data: RELEASED,
  });
  if (result.count !== 1) return null;
  const disconnected = env.state === "LEASED" && env.leaseExpiresAt !== null && env.leaseExpiresAt.getTime() > now.getTime();
  return { disconnected };
}

/**
 * « Recommencer la démo » (visiteur) : sa démo est remise à neuf sur place (relue en base, ce qu'il a ajouté ou changé
 * est effacé), le prêt est gardé. `null` si le prêt n'existe plus.
 */
export async function restartLeasedDemo(token: string | null | undefined, now = new Date()) {
  const env = await findDemoLease(token, now);
  if (!env) return null;
  const result = await syncDemoEnvironment(env.slot, now);
  await touchDemoLease(token, now);
  return { slot: env.slot, ms: result.ms };
}

/**
 * État d'un environnement pour le suivi : utilisé (signe de vie récent), onglet fermé (prêt sans signe de vie depuis
 * DEMO_IDLE_MS, repris si un visiteur en a besoin), en préparation, prête (remise à neuf, personne ne l'a eue depuis)
 * ou libre (déjà utilisée : remise à neuf avant le prochain prêt).
 */
export type DemoEnvironmentStatus = "IN_USE" | "IDLE" | "PREPARING" | "READY" | "FREE";

export function demoEnvironmentStatus(
  env: (Pick<DemoPoolEnvironment, "state" | "leaseExpiresAt" | "updatedAt"> & { preparedAt?: Date | null }) | null,
  now = new Date(),
): DemoEnvironmentStatus {
  if (!env) return "FREE";
  if (env.state === "LEASED" && env.leaseExpiresAt !== null && env.leaseExpiresAt.getTime() > now.getTime()) {
    return env.updatedAt.getTime() < now.getTime() - DEMO_IDLE_MS ? "IDLE" : "IN_USE";
  }
  if (env.state === "PREPARING" && env.updatedAt.getTime() >= now.getTime() - DEMO_PREPARING_STALE_MS) return "PREPARING";
  if (env.state === "READY" && env.preparedAt) return "READY";
  return "FREE";
}

export type DemoEnvironmentRow = {
  slot: number;
  status: DemoEnvironmentStatus;
  leasedAt: Date | null;
  leaseExpiresAt: Date | null;
  /** Dernier signe de vie d'une démo prêtée. */
  lastSeenAt: Date | null;
};

/** Suivi des démos (super admin) : les DEMO_MAX_SLOTS environnements, ouverts ou non, sans donnée de visiteur. */
export async function listDemoEnvironments(now = new Date()): Promise<DemoEnvironmentRow[]> {
  const rows = await prisma.demoPoolEnvironment.findMany({
    where: { slot: { lte: DEMO_MAX_SLOTS } },
    select: { slot: true, state: true, leasedAt: true, leaseExpiresAt: true, updatedAt: true, preparedAt: true },
  });
  return Array.from({ length: DEMO_MAX_SLOTS }, (_, index) => {
    const env = rows.find((row) => row.slot === index + 1) ?? null;
    const status = demoEnvironmentStatus(env, now);
    const leased = status === "IN_USE" || status === "IDLE";
    return {
      slot: index + 1,
      status,
      leasedAt: leased ? env!.leasedAt : null,
      leaseExpiresAt: leased ? env!.leaseExpiresAt : null,
      lastSeenAt: leased ? env!.updatedAt : null,
    };
  });
}
