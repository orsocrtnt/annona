/**
 * VITRINE-ADMIN (PLA-02) — visites du site et démos lancées, un nombre par jour (heure de Paris).
 *
 * Aucune donnée personnelle : ni adresse IP, ni cookie, ni identifiant. On compte donc des pages vues, pas des
 * visiteurs uniques. Seul le site en ligne compte (`VERCEL_ENV=production`) : un poste de développement partage
 * la même base et fausserait les chiffres.
 */
import { prisma } from "@/services/prisma/client";
import { ADMIN_HOME_DAYS, parisDayKey, shiftDayKey } from "@/domains/admin/admin-home.service";
import type { DemoPersona } from "@/domains/demo/demo-scenario";
import { DEMO_PERSONA_LABELS, DEMO_PERSONA_ORDER } from "@/lib/demo/demo-constants";
import type { SitePage } from "@/lib/site-pages";

export type SiteEvent =
  | { kind: "visit"; key: SitePage }
  /** Nouvelle démo prêtée à un visiteur. */
  | { kind: "demo"; key: "start" }
  /** Espace ouvert dans une démo ; un visiteur peut en ouvrir plusieurs. */
  | { kind: "demo-space"; key: DemoPersona };

export interface SiteCounterRow {
  day: Date;
  kind: string;
  key: string;
  count: number;
}

export interface SiteCountersDatabase {
  siteCounter: {
    upsert: (args: {
      where: { day_kind_key: { day: Date; kind: string; key: string } };
      create: SiteCounterRow;
      update: { count: { increment: number } };
    }) => Promise<unknown>;
    findMany: (args: { where: { day: { gte: Date } } }) => Promise<SiteCounterRow[]>;
  };
}

export interface SiteActivity {
  visitsLast30Days: number;
  demosLast30Days: number;
  series: Array<{ day: string; home: number; pricing: number; demos: number }>;
  spaces: Array<{ key: DemoPersona; label: string; count: number }>;
}

const ROBOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor/i;
const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Robots déclarés et navigateurs automatiques : non comptés. */
export function isRobot(userAgent: string | null): boolean {
  return !userAgent || ROBOT.test(userAgent);
}

/** Ajoute 1 au compteur du jour. Ne lève jamais : un comptage manqué ne doit gêner aucun visiteur. */
export async function countSiteEvent(
  event: SiteEvent,
  deps: { db?: SiteCountersDatabase; now?: Date; enabled?: boolean } = {}
): Promise<void> {
  if (!(deps.enabled ?? process.env.VERCEL_ENV === "production")) return;
  const db = deps.db ?? (prisma as unknown as SiteCountersDatabase);
  const id = { day: dbDay(parisDayKey(deps.now ?? new Date())), kind: event.kind, key: event.key };
  try {
    await db.siteCounter.upsert({ where: { day_kind_key: id }, create: { ...id, count: 1 }, update: { count: { increment: 1 } } });
  } catch (error) {
    console.error("[site] compteur non enregistré", error);
  }
}

export function buildSiteActivity(rows: readonly SiteCounterRow[], now: Date): SiteActivity {
  const today = parisDayKey(now);
  const series = Array.from({ length: ADMIN_HOME_DAYS }, (_, index) => ({
    day: shiftDayKey(today, index - (ADMIN_HOME_DAYS - 1)),
    home: 0,
    pricing: 0,
    demos: 0,
  }));
  const byDay = new Map(series.map((entry) => [entry.day, entry]));
  const spaces = new Map<string, number>();
  for (const row of rows) {
    const entry = byDay.get(row.day.toISOString().slice(0, 10));
    if (!entry) continue;
    if (row.kind === "visit" && row.key === "home") entry.home += row.count;
    else if (row.kind === "visit" && row.key === "pricing") entry.pricing += row.count;
    else if (row.kind === "demo") entry.demos += row.count;
    else if (row.kind === "demo-space") spaces.set(row.key, (spaces.get(row.key) ?? 0) + row.count);
  }
  return {
    visitsLast30Days: series.reduce((total, entry) => total + entry.home + entry.pricing, 0),
    demosLast30Days: series.reduce((total, entry) => total + entry.demos, 0),
    series,
    spaces: DEMO_PERSONA_ORDER.map((key) => ({ key, label: DEMO_PERSONA_LABELS[key].title, count: spaces.get(key) ?? 0 })),
  };
}

export async function getSiteActivity(deps: { db?: SiteCountersDatabase; now?: Date } = {}): Promise<SiteActivity> {
  const db = deps.db ?? (prisma as unknown as SiteCountersDatabase);
  const now = deps.now ?? new Date();
  const from = dbDay(shiftDayKey(parisDayKey(now), -(ADMIN_HOME_DAYS - 1)));
  return buildSiteActivity(await db.siteCounter.findMany({ where: { day: { gte: from } } }), now);
}
