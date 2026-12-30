/** VITRINE-ADMIN (PLA-02) : visites du site et démos, comptées par jour sans donnée personnelle. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSiteActivity, countSiteEvent, getSiteActivity, isRobot, type SiteCounterRow, type SiteCountersDatabase } from "../src/domains/admin/site-counters.service";

const NOW = new Date("2026-12-30T12:00:00.000Z");
const read = (path: string) => readFileSync(path, "utf8");

function memoryDb() {
  const rows = new Map<string, SiteCounterRow>();
  const db: SiteCountersDatabase = {
    siteCounter: {
      upsert: async ({ where, create, update }) => {
        const { day, kind, key } = where.day_kind_key;
        const id = `${day.toISOString()}|${kind}|${key}`;
        const existing = rows.get(id);
        if (existing) existing.count += update.count.increment;
        else rows.set(id, { ...create });
      },
      findMany: async ({ where }) => [...rows.values()].filter((row) => row.day >= where.day.gte),
    },
  };
  return { db, rows };
}

test("VITRINE-ADMIN : une ligne par jour de Paris, page et espace ; rien d'autre n'est gardé", async () => {
  const { db, rows } = memoryDb();
  const late = new Date("2026-12-29T23:30:00.000Z"); // 0 h 30 à Paris le 30
  await countSiteEvent({ kind: "visit", key: "home" }, { db, now: late, enabled: true });
  await countSiteEvent({ kind: "visit", key: "home" }, { db, now: NOW, enabled: true });
  await countSiteEvent({ kind: "visit", key: "pricing" }, { db, now: NOW, enabled: true });
  await countSiteEvent({ kind: "demo", key: "start" }, { db, now: NOW, enabled: true });
  await countSiteEvent({ kind: "demo-space", key: "baker" }, { db, now: NOW, enabled: true });
  assert.equal(rows.size, 4);
  assert.deepEqual([...new Set([...rows.values()].flatMap((row) => Object.keys(row)))], ["day", "kind", "key", "count"]);

  const view = await getSiteActivity({ db, now: NOW });
  assert.deepEqual(view.series.at(-1), { day: "2026-12-30", home: 2, pricing: 1, demos: 1 });
  assert.deepEqual([view.series.length, view.visitsLast30Days, view.demosLast30Days], [30, 3, 1]);
  assert.deepEqual(view.spaces.filter((space) => space.count > 0).map((space) => [space.key, space.count]), [["baker", 1]]);
  assert.equal(view.spaces.length, 6, "les six espaces sont affichés, même à zéro");
});

test("VITRINE-ADMIN : hors du site en ligne rien n'est écrit ; une base en panne ne gêne pas le visiteur", async (t) => {
  const { db, rows } = memoryDb();
  await countSiteEvent({ kind: "visit", key: "home" }, { db, now: NOW, enabled: false });
  assert.equal(rows.size, 0);
  t.mock.method(console, "error", () => undefined);
  const broken = { siteCounter: { ...db.siteCounter, upsert: async () => { throw new Error("panne"); } } };
  await countSiteEvent({ kind: "visit", key: "home" }, { db: broken, now: NOW, enabled: true });
});

test("VITRINE-ADMIN : un jour hors des 30 derniers est ignoré ; robots écartés", () => {
  const view = buildSiteActivity([{ day: new Date("2026-11-30T00:00:00.000Z"), kind: "visit", key: "home", count: 9 }], NOW);
  assert.equal(view.visitsLast30Days, 0);
  for (const agent of [null, "", "Googlebot/2.1", "Mozilla/5.0 HeadlessChrome/140"]) assert.equal(isRobot(agent), true, String(agent));
  assert.equal(isRobot("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/604.1"), false);
});

test("VITRINE-ADMIN : ni adresse IP ni cookie dans la route, table fermée à l'API publique, confidentialité à jour", () => {
  assert.doesNotMatch(read("src/app/api/site/visit/route.ts"), /forwarded|real-ip|cookies|requestSource/);
  assert.match(read("src/features/vitrine/visit-counter.tsx"), /credentials: "omit"/);
  const sql = read("prisma/migrations/20261230100000_vitrine_admin_site_counters/migration.sql");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  for (const role of ["PUBLIC", "anon", "authenticated"]) assert.match(sql, new RegExp(`REVOKE ALL PRIVILEGES ON TABLE "site_counters" FROM ${role};`));
  assert.match(read("src/app/confidentialite/page.tsx"), /pages vues de l&apos;accueil et des tarifs/);
});
