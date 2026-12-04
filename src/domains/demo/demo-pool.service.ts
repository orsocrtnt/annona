/**
 * DEMO-1 — prêt des environnements de démo : une démo par visiteur, comme sur TutelLiv.
 *
 * Un visiteur reçoit un environnement libre (prêt, expiré ou abandonné), remis à l'heure du moment par
 * synchronisation (seules les lignes qui changent sont écrites, `syncDemoEnvironment`), et un jeton de prêt aléatoire
 * (cookie). Seule l'empreinte SHA-256 du jeton est gardée : le prêt d'un environnement
 * repris par un autre visiteur cesse aussitôt d'ouvrir ses comptes. Au plus DEMO_MAX_SLOTS environnements.
 *
 * Une démo est rendue quand le visiteur se déconnecte, à la fin de la journée (`demoLeaseExpiry`) ou quand le super
 * admin déconnecte tout le monde (`releaseAllDemoLeases`) ; elle est remise à neuf avant d'être prêtée de nouveau.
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
  const claimed = await prisma.$queryRaw<Array<{ id: string; slot: number; clean_anchor: Date | null }>>`
    WITH candidate AS (
      SELECT "id", CASE WHEN "state" = 'READY' THEN "prepared_at" END AS "clean_anchor"
      FROM "demo_pool_environments"
      WHERE "slot" <= ${DEMO_MAX_SLOTS} AND (
            "state" = 'READY'
         OR ("state" = 'LEASED' AND "lease_expires_at" < ${now})
         OR ("state" = 'PREPARING' AND "updated_at" < ${staleBefore}))
        AND NOT (${notToday} AND "state" = 'READY' AND "prepared_at" >= ${dayStart})
        AND (NOT ${cheapOnly} OR ("state" = 'READY' AND "prepared_at" >= ${yesterdayStart}))
      ORDER BY CASE WHEN "state" = 'READY' THEN "prepared_at" END DESC NULLS LAST, "slot"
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
 * « Quitter la démo » ou déconnexion : l'environnement redevient libre ; il sera remis à neuf (relu en base, ajouts du
 * visiteur effacés) avant d'être prêté de nouveau.
 */
export async function releaseDemoLease(token: string | null | undefined) {
  if (!isDemoLeaseToken(token)) return;
  await prisma.demoPoolEnvironment.updateMany({ where: { leaseKeyHash: hashDemoLeaseToken(token) }, data: RELEASED });
}

/**
 * « Tout déconnecter » (super admin) : tous les prêts sont rendus d'un coup ; les comptes de démo ouverts cessent
 * aussitôt de s'ouvrir (garde du prêt). Une préparation en cours n'est pas touchée : elle se termine, ou est
 * reprise après DEMO_PREPARING_STALE_MS. Renvoie le nombre de visiteurs déconnectés.
 */
export async function releaseAllDemoLeases(now = new Date()) {
  const [disconnected] = await prisma.$transaction([
    prisma.demoPoolEnvironment.count({ where: { state: "LEASED", leaseExpiresAt: { gt: now } } }),
    prisma.demoPoolEnvironment.updateMany({ where: { state: "LEASED" }, data: RELEASED }),
  ]);
  return { disconnected };
}

export type DemoEnvironmentStatus = "IN_USE" | "PREPARING" | "FREE";

/** État d'un environnement pour le suivi : utilisé (prêt en cours), en préparation, ou libre. */
export function demoEnvironmentStatus(
  env: Pick<DemoPoolEnvironment, "state" | "leaseExpiresAt" | "updatedAt"> | null,
  now = new Date(),
): DemoEnvironmentStatus {
  if (!env) return "FREE";
  if (env.state === "LEASED" && env.leaseExpiresAt !== null && env.leaseExpiresAt.getTime() > now.getTime()) return "IN_USE";
  if (env.state === "PREPARING" && env.updatedAt.getTime() >= now.getTime() - DEMO_PREPARING_STALE_MS) return "PREPARING";
  return "FREE";
}

export type DemoEnvironmentRow = {
  slot: number;
  status: DemoEnvironmentStatus;
  leasedAt: Date | null;
  leaseExpiresAt: Date | null;
};

/** Suivi des démos (super admin) : les DEMO_MAX_SLOTS environnements, ouverts ou non, sans donnée de visiteur. */
export async function listDemoEnvironments(now = new Date()): Promise<DemoEnvironmentRow[]> {
  const rows = await prisma.demoPoolEnvironment.findMany({
    where: { slot: { lte: DEMO_MAX_SLOTS } },
    select: { slot: true, state: true, leasedAt: true, leaseExpiresAt: true, updatedAt: true },
  });
  return Array.from({ length: DEMO_MAX_SLOTS }, (_, index) => {
    const env = rows.find((row) => row.slot === index + 1) ?? null;
    const status = demoEnvironmentStatus(env, now);
    const inUse = status === "IN_USE";
    return { slot: index + 1, status, leasedAt: inUse ? env!.leasedAt : null, leaseExpiresAt: inUse ? env!.leaseExpiresAt : null };
  });
}
