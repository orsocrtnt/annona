/**
 * DEMO-1 — synchronisation d'une démo : comparer la journée attendue (`buildDemoScenario`) à ce qui est en base, et
 * n'écrire que les différences (4 décembre 2026, demande d'Orso : « fais en sorte que ça soit comme il le faut »).
 *
 * Une reconstruction complète efface puis réécrit environ 26 000 lignes (dont 23 000 lignes de commande) : sur la base
 * gratuite (taille Nano), quelques visites suffisaient à épuiser le crédit d'entrées-sorties disque et la démo
 * dépassait les 60 s d'une fonction Vercel. Remettre à l'heure une démo du même jour ne change que quelques centaines
 * de lignes (statuts et heures de la journée en cours) ; le jour suivant, environ 10 000.
 *
 * Ce fichier est pur (aucun accès à la base) : description des tables depuis le schéma Prisma, lignes complétées par
 * les valeurs par défaut, comparaison ligne à ligne.
 */
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { DemoScenario } from "@/domains/demo/demo-scenario";

export type SyncRow = Record<string, unknown>;

/** Tables d'une démo, dans l'ordre d'écriture (parents d'abord) ; l'effacement suit l'ordre inverse. */
export const DEMO_SYNC_TABLES = [
  { key: "categories", model: "Category" },
  { key: "products", model: "Product" },
  { key: "productSizes", model: "ProductSize" },
  { key: "zones", model: "DeliveryZone" },
  { key: "slots", model: "Slot" },
  { key: "merchants", model: "Merchant" },
  { key: "merchantPrices", model: "MerchantPrice" },
  { key: "shopPrices", model: "ShopPrice" },
  { key: "users", model: "User" },
  { key: "recurringOrders", model: "RecurringOrder" },
  { key: "recurringOrderLines", model: "RecurringOrderLine" },
  { key: "cakeOrders", model: "CakeOrder" },
  { key: "orders", model: "Order" },
  { key: "orderLines", model: "OrderLine" },
  { key: "rounds", model: "Round" },
  { key: "stops", model: "Stop" },
  { key: "shopStockLots", model: "ShopStockLot" },
  { key: "shopDayCloses", model: "ShopDayClose" },
] as const;

export type DemoSyncTableKey = (typeof DEMO_SYNC_TABLES)[number]["key"];
export type DemoSyncTables = Record<DemoSyncTableKey, SyncRow[]>;

type DmmfModel = (typeof Prisma.dmmf.datamodel.models)[number];
type DmmfField = DmmfModel["fields"][number];

export type ModelInfo = {
  name: string;
  table: string;
  /** Délégué Prisma (`orderLine` pour `OrderLine`). */
  delegate: string;
  fields: DmmfField[];
  columnOf: (field: string) => string;
  /** Colonne `@updatedAt`, remise à l'heure à chaque mise à jour. */
  updatedAtColumn: string | null;
};

const models = new Map(Prisma.dmmf.datamodel.models.map((model) => [model.name, model]));

export function modelInfo(name: string): ModelInfo {
  const model = models.get(name);
  if (!model) throw new Error(`Modèle Prisma inconnu : ${name}`);
  const fields = model.fields.filter((field) => field.kind === "scalar" || field.kind === "enum");
  const columns = new Map(fields.map((field) => [field.name, field.dbName ?? field.name]));
  const updatedAt = fields.find((field) => field.isUpdatedAt);
  return {
    name,
    table: model.dbName ?? model.name,
    delegate: name.charAt(0).toLowerCase() + name.slice(1),
    fields,
    columnOf: (field) => columns.get(field) ?? field,
    updatedAtColumn: updatedAt ? (updatedAt.dbName ?? updatedAt.name) : null,
  };
}

/**
 * Modèles propres à une entreprise mais absents de la démo écrite (factures, notifications, journaux…) : ce qu'un
 * visiteur y a créé est effacé quand sa démo est remise à neuf. Tiré du schéma : un modèle ajouté plus tard est couvert.
 */
export function demoExtraModels(): string[] {
  const written = new Set<string>(["Company", "DemoPoolEnvironment", ...DEMO_SYNC_TABLES.map((table) => table.model)]);
  return Prisma.dmmf.datamodel.models
    .filter((model) => !written.has(model.name) && model.fields.some((field) => field.name === "companyId"))
    .map((model) => model.name);
}

/**
 * Effacement, en une seule requête, de tout ce qu'une entreprise a dans les tables hors de la démo écrite (une
 * requête par table coûtait un aller-retour chacune, soit plusieurs secondes sur une base lente).
 */
export function extraModelsDeleteSql(): string {
  const parts = demoExtraModels().map((name, index) => {
    const info = modelInfo(name);
    return `d${index} AS (DELETE FROM "${info.table}" WHERE "${info.columnOf("companyId")}" = $1)`;
  });
  return `WITH ${parts.join(", ")} SELECT 1`;
}

const hasFunctionDefault = (field: DmmfField) =>
  field.default !== undefined && field.default !== null && typeof field.default === "object" && !Array.isArray(field.default);

/**
 * Clé d'une table pour la comparaison et les écritures. Les lignes de commande se retrouvent par (commande, produit,
 * variante), clé unique du schéma : celles écrites avant le 4 décembre 2026 portent un identifiant aléatoire, qu'on
 * garde (le réécrire coûterait autant qu'une reconstruction).
 */
export function keyFieldsOf(model: string): string[] {
  return model === "OrderLine" ? ["orderId", "productId", "variantKey"] : ["id"];
}

/**
 * Champs comparés d'une table : tous les champs simples, sauf la date de mise à jour automatique, les champs à valeur
 * calculée par la base (`now()`, `cuid()`) que la démo ne fixe pas (date de création des commandes, etc.), et
 * l'identifiant des tables qui se retrouvent par une autre clé.
 */
export function comparedFields(info: ModelInfo, target: SyncRow[]): DmmfField[] {
  const provided = new Set(target.flatMap((row) => Object.keys(row)));
  const keys = keyFieldsOf(info.name);
  return info.fields.filter((field) => {
    if (field.isUpdatedAt) return false;
    if (field.name === "id") return keys.includes("id");
    return !hasFunctionDefault(field) || provided.has(field.name);
  });
}

function staticDefault(field: DmmfField): unknown {
  if (field.default === undefined || field.default === null || hasFunctionDefault(field)) return null;
  if (field.type === "Json" && typeof field.default === "string") return JSON.parse(field.default);
  return field.default;
}

/** Ligne complète : les champs absents prennent la valeur par défaut du schéma (ou `null`), comme à l'écriture. */
export function completeRow(fields: DmmfField[], row: SyncRow): SyncRow {
  const complete: SyncRow = {};
  for (const field of fields) complete[field.name] = row[field.name] === undefined ? staticDefault(field) : row[field.name];
  return complete;
}

function stable(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.map(stable);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, stable(record[key])]));
  }
  return value;
}

/** Empreinte comparable d'une ligne complète (dates en ISO, objets JSON à clés triées). */
export function rowSignature(fields: DmmfField[], row: SyncRow): string {
  return JSON.stringify(fields.map((field) => stable(row[field.name])));
}

/** Clé d'une ligne complète (voir `keyFieldsOf`). */
export function rowKey(model: string, row: SyncRow): string {
  return keyFieldsOf(model).map((field) => String(row[field] ?? "")).join("|");
}

export type TableDiff = {
  inserts: SyncRow[];
  /** Lignes en base à effacer (complètes : leur clé suffit). */
  deletes: SyncRow[];
  /** Lignes voulues qui remplacent celles de même clé. */
  updates: SyncRow[];
};

/** Compare les lignes en base (ou attendues avant) aux lignes voulues ; les deux listes sont des lignes complètes. */
export function diffTable(model: string, fields: DmmfField[], current: SyncRow[], target: SyncRow[]): TableDiff {
  const existing = new Map(current.map((row) => [rowKey(model, row), row]));
  const diff: TableDiff = { inserts: [], deletes: [], updates: [] };
  const kept = new Set<string>();
  for (const row of target) {
    const key = rowKey(model, row);
    const found = existing.get(key);
    if (!found) {
      diff.inserts.push(row);
      continue;
    }
    kept.add(key);
    if (rowSignature(fields, found) !== rowSignature(fields, row)) diff.updates.push(row);
  }
  for (const [key, row] of existing) if (!kept.has(key)) diff.deletes.push(row);
  return diff;
}

/** Valeur JSON d'une ligne pour `jsonb_populate_recordset` : colonnes de la base, dates en ISO, JSON tel quel. */
export function sqlRecord(info: ModelInfo, fields: DmmfField[], row: SyncRow): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const field of fields) {
    const value = row[field.name];
    record[info.columnOf(field.name)] = value instanceof Date ? value.toISOString() : (value ?? null);
  }
  return record;
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

function keyMatch(info: ModelInfo) {
  return keyFieldsOf(info.name)
    .map((field) => `t.${quote(info.columnOf(field))} = v.${quote(info.columnOf(field))}`)
    .join(" AND ");
}

/**
 * Mise à jour groupée en une requête : chaque ligne de `$1` (tableau JSON de `sqlRecord`) remplace la ligne de même
 * clé. Postgres convertit lui-même chaque valeur au type de sa colonne (`jsonb_populate_recordset`).
 */
export function bulkUpdateSql(info: ModelInfo, fields: DmmfField[]): string {
  const keys = new Set(keyFieldsOf(info.name));
  const sets = fields
    .filter((field) => !keys.has(field.name))
    .map((field) => `${quote(info.columnOf(field.name))} = v.${quote(info.columnOf(field.name))}`);
  if (info.updatedAtColumn) sets.push(`${quote(info.updatedAtColumn)} = now()`);
  return (
    `UPDATE ${quote(info.table)} AS t SET ${sets.join(", ")} ` +
    `FROM jsonb_populate_recordset(NULL::${quote(info.table)}, $1::jsonb) AS v WHERE ${keyMatch(info)}`
  );
}

/** Effacement groupé en une requête : les lignes de même clé que celles de `$1` (tableau JSON de `sqlRecord`). */
export function bulkDeleteSql(info: ModelInfo): string {
  return `DELETE FROM ${quote(info.table)} AS t USING jsonb_populate_recordset(NULL::${quote(info.table)}, $1::jsonb) AS v WHERE ${keyMatch(info)}`;
}

/** Empreinte du scénario : la démo en base n'est comparée « de mémoire » que si le code du scénario n'a pas changé. */
export function demoScenarioHash(scenario: DemoScenario): string {
  return createHash("sha256").update(JSON.stringify(scenario)).digest("hex");
}

export const DEMO_SCENARIO_HASH_KEY = "demoScenarioHash";

/** Réglages de l'entreprise de démo, avec l'empreinte du scénario qui l'a écrite. */
export function companyWithHash(scenario: DemoScenario): SyncRow {
  const settings = (scenario.company.settings ?? {}) as Record<string, unknown>;
  return { ...scenario.company, settings: { ...settings, [DEMO_SCENARIO_HASH_KEY]: demoScenarioHash(scenario) } };
}
