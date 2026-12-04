// DEMO-1 — synchronisation d'une démo (4 décembre 2026) : seules les lignes qui changent sont écrites, pour tenir sur
// la base gratuite (crédit d'entrées-sorties disque) et sous les 60 s d'une fonction Vercel.
import assert from "node:assert/strict";
import test from "node:test";
import { buildDemoScenario } from "@/domains/demo/demo-scenario";
import {
  bulkDeleteSql,
  bulkUpdateSql,
  comparedFields,
  companyWithHash,
  completeRow,
  DEMO_SCENARIO_HASH_KEY,
  DEMO_SYNC_TABLES,
  demoExtraModels,
  demoScenarioHash,
  diffTable,
  extraModelsDeleteSql,
  modelInfo,
  rowKey,
  rowSignature,
  sqlRecord,
  type SyncRow,
} from "@/domains/demo/demo-sync";

type Scenario = ReturnType<typeof buildDemoScenario>;
const rows = (scenario: Scenario, key: (typeof DEMO_SYNC_TABLES)[number]["key"]) =>
  (key === "users" ? [] : scenario[key]) as unknown as SyncRow[];

/** Écritures d'une synchronisation de `from` vers `to` (même environnement), table par table. */
function writes(from: Date, to: Date) {
  const before = buildDemoScenario({ slot: 2, now: from });
  const after = buildDemoScenario({ slot: 2, now: to });
  const total = { inserts: 0, deletes: 0, updates: 0 };
  for (const { key, model } of DEMO_SYNC_TABLES) {
    const fields = comparedFields(modelInfo(model), rows(after, key));
    const complete = (list: SyncRow[]) => list.map((row) => completeRow(fields, row));
    const diff = diffTable(model, fields, complete(rows(before, key)), complete(rows(after, key)));
    total.inserts += diff.inserts.length;
    total.deletes += diff.deletes.length;
    total.updates += diff.updates.length;
  }
  return total;
}

test("DEMO-1 synchronisation : chaque ligne a un identifiant stable et unique, d'une construction à l'autre", () => {
  const now = new Date("2026-12-04T09:30:00Z");
  const a = buildDemoScenario({ slot: 3, now });
  const b = buildDemoScenario({ slot: 3, now });
  assert.equal(JSON.stringify(a), JSON.stringify(b), "même environnement, même instant : même journée");
  for (const { key, model } of DEMO_SYNC_TABLES) {
    if (key === "users") continue;
    const list = rows(a, key).map((row) => completeRow(comparedFields(modelInfo(model), rows(a, key)), row));
    assert.ok(rows(a, key).every((row) => typeof row.id === "string" && row.id.startsWith("demopool_03_")), `${key} : identifiant de l'environnement`);
    assert.equal(new Set(rows(a, key).map((row) => row.id)).size, list.length, `${key} : identifiants uniques`);
    assert.equal(new Set(list.map((row) => rowKey(model, row))).size, list.length, `${key} : clés de comparaison uniques`);
  }
  assert.equal(a.orderLines.length > 2_000, true, "une démo compte plusieurs milliers de lignes de commande");
});

test("DEMO-1 synchronisation : remettre une démo à l'heure du même jour écrit peu de lignes, et jamais n'en efface", () => {
  const halfHour = writes(new Date("2026-12-04T08:00:00Z"), new Date("2026-12-04T08:30:00Z"));
  assert.equal(halfHour.inserts, 0);
  assert.equal(halfHour.deletes, 0);
  assert.ok(halfHour.updates > 0 && halfHour.updates < 1_000, `30 min plus tard : ${halfHour.updates} lignes`);
  const afternoon = writes(new Date("2026-12-04T03:00:00Z"), new Date("2026-12-04T15:30:00Z"));
  assert.ok(afternoon.inserts + afternoon.deletes + afternoon.updates < 2_000, "de la nuit à l'après-midi : moins de 2 000 lignes");
  // Le jour suivant : un jour d'historique sort, un jour entre ; bien moins que 26 000 effacées puis 26 000 réécrites.
  const nextDay = writes(new Date("2026-12-03T15:00:00Z"), new Date("2026-12-04T15:00:00Z"));
  assert.ok(nextDay.inserts > 0 && nextDay.deletes > 0);
  assert.ok(nextDay.inserts + nextDay.deletes + nextDay.updates < 15_000, `jour suivant : ${JSON.stringify(nextDay)}`);
  assert.deepEqual(writes(new Date("2026-12-04T08:00:00Z"), new Date("2026-12-04T08:00:00Z")), { inserts: 0, deletes: 0, updates: 0 });
});

test("DEMO-1 synchronisation : une ligne de commande d'avant le 4 décembre (identifiant aléatoire) est retrouvée par sa clé et gardée", () => {
  const scenario = buildDemoScenario({ slot: 1, now: new Date("2026-12-04T09:00:00Z") });
  const fields = comparedFields(modelInfo("OrderLine"), scenario.orderLines as unknown as SyncRow[]);
  assert.ok(!fields.some((field) => field.name === "id"), "l'identifiant d'une ligne de commande n'est ni comparé ni réécrit");
  const target = completeRow(fields, scenario.orderLines[0] as unknown as SyncRow);
  const legacy = { ...target, quantityDelivered: 999 };
  const diff = diffTable("OrderLine", fields, [legacy], [target]);
  assert.deepEqual(diff.inserts, []);
  assert.deepEqual(diff.deletes, []);
  assert.deepEqual(diff.updates, [target], "seule la quantité change");
  assert.deepEqual(diffTable("OrderLine", fields, [target], [target]), { inserts: [], deletes: [], updates: [] });
  // Ajout d'un visiteur (absent de la journée attendue) : effacé, par sa clé.
  const extra = { ...target, productId: "demopool_01_product_autre" };
  assert.deepEqual(diffTable("OrderLine", fields, [target, extra], [target]).deletes, [extra]);
  const sql = bulkUpdateSql(modelInfo("OrderLine"), fields);
  assert.match(sql, /WHERE t\."order_id" = v\."order_id" AND t\."product_id" = v\."product_id" AND t\."variant_key" = v\."variant_key"$/);
  assert.doesNotMatch(sql, /"id" = v\."id"/);
  assert.match(bulkDeleteSql(modelInfo("OrderLine")), /^DELETE FROM "order_lines" AS t USING jsonb_populate_recordset\(NULL::"order_lines", \$1::jsonb\) AS v WHERE t\."order_id" = v\."order_id"/);
});

test("DEMO-1 synchronisation : comparaison complète (valeurs par défaut, dates, JSON), dates de mise à jour ignorées", () => {
  const info = modelInfo("Order");
  const order = buildDemoScenario({ slot: 1, now: new Date("2026-12-04T09:00:00Z") }).orders[0] as unknown as SyncRow;
  const fields = comparedFields(info, [order]);
  const names = fields.map((field) => field.name);
  assert.ok(names.includes("id") && names.includes("status") && names.includes("invoiceId"), "champ absent de la démo comparé aussi");
  assert.ok(!names.includes("updatedAt"), "date de mise à jour automatique ignorée");
  assert.ok(!names.includes("createdAt"), "date de création calculée par la base, que la démo ne fixe pas, ignorée");
  const complete = completeRow(fields, order);
  assert.equal(complete.invoiceId, null, "champ facultatif absent : null, comme à l'écriture");
  // Une facture rattachée par un visiteur est détachée à la remise à neuf.
  assert.notEqual(rowSignature(fields, { ...complete, invoiceId: "cminvoice" }), rowSignature(fields, complete));
  // Même instant en Date ou en texte ISO, mêmes réglages JSON dans un autre ordre : identiques.
  const company = modelInfo("Company");
  const companyFields = comparedFields(company, [{ id: "c", settings: { a: 1, b: [1, 2] } }]);
  assert.equal(
    rowSignature(companyFields, completeRow(companyFields, { id: "c", settings: { b: [1, 2], a: 1 } })),
    rowSignature(companyFields, completeRow(companyFields, { id: "c", settings: { a: 1, b: [1, 2] } })),
  );
  const date = new Date("2026-12-04T05:10:00Z");
  assert.equal(sqlRecord(info, fields, { ...complete, deliveredAt: date }).delivered_at, "2026-12-04T05:10:00.000Z");
});

test("DEMO-1 synchronisation : mise à jour groupée en une requête, conversion des types par Postgres", () => {
  const info = modelInfo("Stop");
  const sql = bulkUpdateSql(info, comparedFields(info, [{ id: "x", status: "PENDING" }]));
  assert.match(sql, /^UPDATE "stops" AS t SET /);
  assert.match(sql, /"status" = v\."status"/);
  assert.match(sql, /"updated_at" = now\(\)/, "date de mise à jour remise à l'heure");
  assert.doesNotMatch(sql, /SET[^F]*"id" = v\."id"/, "la clé n'est pas réécrite");
  assert.match(sql, /FROM jsonb_populate_recordset\(NULL::"stops", \$1::jsonb\) AS v WHERE t\."id" = v\."id"$/);
  // Une table sans date de mise à jour automatique n'en reçoit pas.
  const closes = modelInfo("ShopDayClose");
  assert.doesNotMatch(bulkUpdateSql(closes, comparedFields(closes, [{ id: "x" }])), /updated_at/);
});

test("DEMO-1 synchronisation : ce qu'un visiteur ajoute hors de la journée (factures, notifications…) est effacé", () => {
  const extra = demoExtraModels();
  for (const model of ["Invoice", "InvoiceLine", "Payment", "AuditLog", "ClientNotification", "SupportTicket", "Promotion", "DriverLocation"]) {
    assert.ok(extra.includes(model), model);
  }
  for (const model of ["Company", "DemoPoolEnvironment", "Order", "OrderLine", "User", "Role"]) assert.ok(!extra.includes(model), model);
  // Une seule requête (un aller-retour), filtrée par entreprise sur chaque table.
  const sql = extraModelsDeleteSql();
  assert.match(sql, /^WITH d0 AS \(DELETE FROM "[a-z_]+" WHERE "company_id" = \$1\)/);
  assert.equal((sql.match(/DELETE FROM/g) ?? []).length, extra.length);
  assert.match(sql, /DELETE FROM "invoices" WHERE "company_id" = \$1/);
  assert.doesNotMatch(sql, /demo_pool_environments|"orders"/);
});

test("DEMO-1 synchronisation : la démo n'est comparée de mémoire que si le code du scénario n'a pas changé", () => {
  const now = new Date("2026-12-04T09:00:00Z");
  const scenario = buildDemoScenario({ slot: 1, now });
  const hash = demoScenarioHash(scenario);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(demoScenarioHash(buildDemoScenario({ slot: 1, now })), hash);
  assert.notEqual(demoScenarioHash(buildDemoScenario({ slot: 1, now: new Date("2026-12-04T09:30:00Z") })), hash);
  const changed = { ...scenario, orders: scenario.orders.slice(1) };
  assert.notEqual(demoScenarioHash(changed), hash, "scénario modifié : relu en base");
  const company = companyWithHash(scenario) as { settings: Record<string, unknown> };
  assert.equal(company.settings[DEMO_SCENARIO_HASH_KEY], hash);
  assert.equal(company.settings.demo, true, "réglages de la démo gardés");
});

test("DEMO-1 synchronisation : de mémoire si la démo est intacte, sinon relue ; ancienne démo sans empreinte : réécrite", async () => {
  const { readFileSync } = await import("node:fs");
  const service = readFileSync(new URL("../src/domains/demo/demo-provision.service.ts", import.meta.url), "utf8");
  const sync = service.split("export async function syncDemoEnvironment")[1] ?? "";
  assert.match(sync, /const fromMemory = before !== null && storedHash === demoScenarioHash\(before\);/);
  assert.match(sync, /if \(!fromMemory && typeof storedHash !== "string"\) \{[\s\S]*?provisionDemoEnvironment\(slot, now\)/);
  // Une seule transaction, sous les 60 s de Vercel ; une contrainte refusée passe à la réécriture complète.
  assert.match(service, /const SYNC_TRANSACTION_TIMEOUT_MS = 45_000;/);
  assert.match(sync, /if \(!isConstraintError\(error\)\) throw error;[\s\S]*?provisionDemoEnvironment\(slot, now\)/);
  // Toute écriture complète pose l'empreinte du scénario sur l'entreprise.
  assert.match(service, /tx\.company\.createMany\(\{ data: \[companyWithHash\(scenario\)/);
});
