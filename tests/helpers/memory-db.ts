/**
 * Base Prisma en mémoire pour les tests CAT-1, CMD-1, LOCK-1 et BOU-1. Reproduit seulement ce dont les services
 * testés ont besoin : égalité, `in`, `gte`/`gt`/`lte`/`lt`, `not`, clés uniques composées
 * (`merchantId_productId: {…}`), `OR`, `AND`, `NOT`. Un filtre inconnu fait échouer le test plutôt que d'être ignoré.
 * `select` et `include` sont ignorés : la ligne complète est renvoyée, enrichie par `decorate`.
 */
type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const OPERATORS = new Set(["in", "notIn", "gte", "gt", "lte", "lt", "not", "equals", "startsWith"]);

function comparable(value: unknown) {
  return value instanceof Date ? value.getTime() : (value as number | string);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !(value instanceof Date) && !Array.isArray(value);
}

function matchField(actual: unknown, condition: unknown): boolean {
  if (!isPlainObject(condition)) return comparable(actual) === comparable(condition);
  for (const [operator, expected] of Object.entries(condition)) {
    if (!OPERATORS.has(operator)) throw new Error(`memory-db : opérateur non simulé « ${operator} »`);
    const a = comparable(actual);
    if (operator === "in" && !(expected as unknown[]).map(comparable).includes(a)) return false;
    if (operator === "notIn" && (expected as unknown[]).map(comparable).includes(a)) return false;
    if (operator === "equals" && a !== comparable(expected)) return false;
    if (operator === "startsWith" && !(typeof actual === "string" && actual.startsWith(expected as string))) return false;
    if (operator === "not" && a === comparable(expected)) return false;
    if (operator === "gte" && !(a >= comparable(expected))) return false;
    if (operator === "gt" && !(a > comparable(expected))) return false;
    if (operator === "lte" && !(a <= comparable(expected))) return false;
    if (operator === "lt" && !(a < comparable(expected))) return false;
  }
  return true;
}

export function matches(row: Row, where: Where | undefined): boolean {
  if (!where) return true;
  for (const [key, condition] of Object.entries(where)) {
    if (condition === undefined) continue;
    if (key === "OR") {
      if (!(condition as Where[]).some((part) => matches(row, part))) return false;
      continue;
    }
    if (key === "AND") {
      if (!(condition as Where[]).every((part) => matches(row, part))) return false;
      continue;
    }
    if (key === "NOT") {
      // DEMO-1 : les traitements planifiés écartent les entreprises de démo (`NOT: { id: { startsWith } }`).
      const parts = Array.isArray(condition) ? (condition as Where[]) : [condition as Where];
      if (parts.some((part) => matches(row, part))) return false;
      continue;
    }
    if (key.includes("_") && isPlainObject(condition) && !Object.keys(condition).some((k) => OPERATORS.has(k))) {
      // Clé unique composée : merchantId_deliveryDate_slotId: { merchantId, deliveryDate, slotId }.
      if (!matches(row, condition)) return false;
      continue;
    }
    // Champ absent d'une ligne de test (colonne ajoutée depuis) : vaut null pour un opérateur ({ in }, { not }…).
    if (!(key in row) && isPlainObject(condition) && !Object.keys(condition).some((k) => OPERATORS.has(k))) throw new Error(`memory-db : filtre de relation non simulé « ${key} »`);
    if (!matchField(row[key], condition)) return false;
  }
  return true;
}

let sequence = 0;

/**
 * Valeurs par défaut des colonnes ajoutées depuis l'écriture des tests (comme `@default` en base) : une
 * ligne de test qui ne les donne pas les reçoit, pour que les filtres sur ces colonnes se comportent comme
 * en base. Lot 2 : un client est de type « CLIENT » et une catégorie de famille « BREAD » par défaut.
 */
const COLUMN_DEFAULTS: Record<string, Row> = {
  merchant: { kind: "CLIENT" },
  category: { family: "BREAD" },
  // Lot 2, demande 5 : un arrêt créé par le calcul des tournées est « en attente », comme en base.
  stop: { status: "PENDING" },
  // Lot 2, demande 9 : une commande de gâteau est « enregistrée » à sa création.
  cakeOrder: { status: "ORDERED" },
  // Lot 2, demande 10 : ligne simple = variante « ».
  orderLine: { variantKey: "" },
};

/** `{ increment: n }` comme Prisma ; toute autre valeur est écrite telle quelle. */
function applyData(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (isPlainObject(value) && typeof value.increment === "number") row[key] = Number(row[key] ?? 0) + value.increment;
    else row[key] = value;
  }
  row.updatedAt = new Date();
}

export interface MemoryDbOptions {
  /** Ajoute les relations attendues par le service (ex. `category` d'un produit). */
  decorate?: Record<string, (row: Row, tables: Record<string, Row[]>) => Row>;
}

export function createMemoryDb(tables: Record<string, Row[]>, options: MemoryDbOptions = {}) {
  const view = (model: string, row: Row) => {
    const decorate = options.decorate?.[model];
    return decorate ? { ...row, ...decorate(row, tables) } : { ...row };
  };

  function delegate(model: string) {
    const defaults = COLUMN_DEFAULTS[model];
    // Une lecture ne crée pas de table vide (les instantanés « rien de B modifié » restent identiques).
    const rows = () => tables[model] ?? [];
    // Les valeurs par défaut servent au filtre seulement : les lignes de test ne sont jamais modifiées par une lecture.
    const test = (candidate: Row, where: Where | undefined) => matches(defaults ? { ...defaults, ...candidate } : candidate, where);
    const create = (data: Row) => {
      const now = new Date();
      // Comme en base : les valeurs par défaut des colonnes s'appliquent à la création.
      const row: Row = { id: `${model}_${++sequence}`, createdAt: now, updatedAt: now, ...defaults, ...data };
      (tables[model] ??= []).push(row);
      return row;
    };
    return {
      findFirst: async ({ where }: { where?: Where } = {}) => {
        const row = rows().find((candidate) => test(candidate, where));
        return row ? view(model, row) : null;
      },
      findUnique: async ({ where }: { where: Where }) => {
        const row = rows().find((candidate) => test(candidate, where));
        return row ? view(model, row) : null;
      },
      findMany: async ({ where, take }: { where?: Where; take?: number } = {}) => {
        const found = rows().filter((candidate) => test(candidate, where)).map((row) => view(model, row));
        return typeof take === "number" ? found.slice(0, take) : found;
      },
      count: async ({ where }: { where?: Where } = {}) => rows().filter((candidate) => test(candidate, where)).length,
      create: async ({ data }: { data: Row }) => view(model, create(data)),
      createMany: async ({ data }: { data: Row[] }) => {
        data.forEach(create);
        return { count: data.length };
      },
      update: async ({ where, data }: { where: Where; data: Row }) => {
        const row = rows().find((candidate) => test(candidate, where));
        if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
        applyData(row, data);
        return view(model, row);
      },
      updateMany: async ({ where, data }: { where: Where; data: Row }) => {
        const found = rows().filter((candidate) => test(candidate, where));
        found.forEach((row) => applyData(row, data));
        return { count: found.length };
      },
      upsert: async ({ where, update, create: createData }: { where: Where; update: Row; create: Row }) => {
        const row = rows().find((candidate) => test(candidate, where));
        if (row) {
          Object.assign(row, update, { updatedAt: new Date() });
          return view(model, row);
        }
        return view(model, create(createData));
      },
      delete: async ({ where }: { where: Where }) => {
        const index = rows().findIndex((candidate) => test(candidate, where));
        if (index < 0) throw Object.assign(new Error("Record to delete does not exist."), { code: "P2025" });
        return rows().splice(index, 1)[0];
      },
      deleteMany: async ({ where }: { where?: Where } = {}) => {
        const kept = rows().filter((candidate) => !test(candidate, where));
        const count = rows().length - kept.length;
        tables[model] = kept;
        return { count };
      },
    };
  }

  const db: Record<string, unknown> = {
    // Verrou consultatif (LOCK-1) : sans effet en mémoire, les appels y sont déjà séquentiels.
    $queryRaw: async () => [{ locked: 1 }],
    $transaction: async (arg: unknown) => {
      if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(db);
      return Promise.all(arg as Promise<unknown>[]);
    },
  };
  for (const model of ["company", "merchant", "category", "product", "merchantPrice", "promotion", "promotionMerchant", "slot", "order", "orderLine", "recurringOrder", "recurringOrderLine", "round", "stop", "auditLog", "user", "role", "driverLocation", "invoice", "invoiceLine", "payment", "operationJob", "deliveryZone", "productSize", "shopPrice", "shopStockLot", "shopDayClose", "clientNotification", "cakeOrder"]) {
    db[model] = delegate(model);
  }
  return db;
}
