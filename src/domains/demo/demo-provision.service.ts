/**
 * DEMO-1 — écrit en base la journée de démo d'un environnement (`buildDemoScenario`), remise à l'heure du moment.
 *
 * Deux façons d'écrire :
 * - `syncDemoEnvironment` (4 décembre 2026) : compare la journée attendue à ce qui est en base et n'écrit que les
 *   différences, dans une seule transaction. C'est le chemin ordinaire : remettre à l'heure une démo du même jour ne
 *   touche que quelques centaines de lignes, au lieu d'en effacer et réécrire environ 26 000.
 * - `provisionDemoEnvironment` : efface l'entreprise de l'environnement et réécrit tout. Gardée pour un environnement
 *   neuf, ou en recours si la synchronisation bute sur une contrainte de la base.
 *
 * Un visiteur ne voit jamais un environnement à moitié écrit. Les comptes de connexion Supabase sont créés une fois
 * (adresse `@demo.annona.example`, mot de passe aléatoire jamais affiché) et réutilisés : on n'y entre que par la
 * page /demo, avec le cookie de prêt.
 */
import { randomBytes } from "node:crypto";
import { Prisma, type SystemRole } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { createAdminClient } from "@/services/supabase/admin";
import { buildDemoScenario, type DemoScenario } from "@/domains/demo/demo-scenario";
import { hashManagerCode, managerCodeMatches } from "@/domains/shop/shop-prices.service";
import { DEMO_SHOP_MANAGER_CODE } from "@/lib/demo/demo-constants";
import {
  bulkDeleteSql,
  bulkUpdateSql,
  comparedFields,
  companyWithHash,
  completeRow,
  DEMO_SCENARIO_HASH_KEY,
  DEMO_SYNC_TABLES,
  demoScenarioHash,
  diffTable,
  extraModelsDeleteSql,
  modelInfo,
  sqlRecord,
  type DemoSyncTableKey,
  type SyncRow,
  type TableDiff,
} from "@/domains/demo/demo-sync";

/** Lignes par insertion : sous la limite de 65 535 paramètres de Postgres, même pour les tables larges. */
const CHUNK = 1_500;
const TRANSACTION_TIMEOUT_MS = 120_000;
/** Synchronisation : sous les 60 s d'une fonction Vercel, pour qu'une base lente annule proprement au lieu de couper. */
const SYNC_TRANSACTION_TIMEOUT_MS = 45_000;
/** Lignes par mise à jour groupée (une seule requête par lot). */
const UPDATE_CHUNK = 1_000;

/** `DEMO_SYNC_TRACE=1` : durée de chaque étape de la synchronisation dans les journaux (diagnostic d'une base lente). */
async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  if (process.env.DEMO_SYNC_TRACE !== "1") return run();
  const started = Date.now();
  try {
    return await run();
  } finally {
    console.info(`[demo:sync] ${label} ${Date.now() - started} ms`);
  }
}

type AuthAdmin = ReturnType<typeof createAdminClient>["auth"]["admin"];

/** Compte Supabase d'une adresse de démo : créé confirmé s'il manque, sinon retrouvé (lien généré sans envoi). */
export async function ensureDemoAuthUser(admin: AuthAdmin, email: string, known?: string): Promise<string> {
  if (known) return known;
  const created = await admin.createUser({
    email,
    email_confirm: true,
    password: randomBytes(24).toString("base64url"),
    user_metadata: { demo: true },
  });
  if (created.data.user) return created.data.user.id;
  // Déjà inscrit (reconstruction après une coupure) : `generateLink` renvoie le compte sans rien envoyer.
  const link = await admin.generateLink({ type: "magiclink", email });
  if (link.data.user) return link.data.user.id;
  throw new Error(`Compte de démo introuvable (${email}) : ${created.error?.message ?? link.error?.message ?? "inconnu"}`);
}

async function insertChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

/** Rôle système de chaque `SystemRole` utilisé par la démo (créés par le seed de référence). */
async function systemRoleIds(roles: SystemRole[]): Promise<Map<SystemRole, string>> {
  const found = await prisma.role.findMany({
    where: { systemRole: { in: roles }, isSystem: true },
    select: { id: true, systemRole: true },
    orderBy: { createdAt: "asc" },
  });
  const map = new Map<SystemRole, string>();
  for (const role of found) if (!map.has(role.systemRole)) map.set(role.systemRole, role.id);
  for (const role of roles) if (!map.has(role)) throw new Error(`Rôle système absent : ${role} (seed de référence non appliqué ?)`);
  return map;
}

/** Lignes `users` de la démo : comptes Supabase retrouvés ou créés, rôles système du seed de référence. */
async function demoUserRows(scenario: DemoScenario): Promise<Prisma.UserCreateManyInput[]> {
  const emails = scenario.users.map((user) => user.email);
  // Comptes Supabase réutilisés : l'adresse est stable d'une écriture à l'autre.
  const existing = await prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true, authId: true } });
  const known = new Map(existing.map((user) => [user.email, user.authId]));
  const missing = emails.filter((email) => !known.get(email));
  if (missing.length) {
    // Comptes déjà inscrits dans Supabase Auth (même base) : retrouvés directement, sans l'API Auth, lente ou
    // indisponible quand la base manque de crédit disque (4 décembre 2026). Sans droit de lecture, on passe par l'API.
    const registered = await prisma
      .$queryRaw<Array<{ id: string; email: string }>>`SELECT id::text AS id, email FROM auth.users WHERE email = ANY(${missing})`
      .catch(() => []);
    for (const row of registered) known.set(row.email, row.id);
    const unknown = missing.filter((email) => !known.get(email));
    if (unknown.length) {
      const admin = createAdminClient().auth.admin;
      for (const email of unknown) known.set(email, await ensureDemoAuthUser(admin, email));
    }
  }
  const roleIds = await systemRoleIds([...new Set(scenario.users.map((user) => user.role))]);
  return scenario.users.map((user) => ({
    id: user.id,
    authId: known.get(user.email)!,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    status: "ACTIVE",
    companyId: scenario.companyId,
    roleId: roleIds.get(user.role)!,
    merchantId: user.merchantId,
    settings: { demo: true },
  }));
}

/**
 * Clients avec le code responsable des boutiques (LOT2-D4), affiché sur la page /demo : jamais rangé en clair.
 * L'empreinte est salée, donc différente à chaque calcul : celle déjà en base est gardée tant qu'elle ouvre toujours
 * avec le code de la démo (sinon chaque synchronisation réécrirait les boutiques, ou garderait un code changé).
 */
async function merchantRows(scenario: DemoScenario, storedHashes: Map<string, string | null> = new Map()) {
  let fresh: string | null = null;
  const rows: Array<DemoScenario["merchants"][number] & { managerCodeHash?: string | null }> = [];
  for (const merchant of scenario.merchants) {
    if (merchant.kind !== "SHOP") {
      rows.push(merchant);
      continue;
    }
    const stored = storedHashes.get(String(merchant.id)) ?? null;
    const managerCodeHash = (await managerCodeMatches(DEMO_SHOP_MANAGER_CODE, stored)) ? stored : (fresh ??= await hashManagerCode(DEMO_SHOP_MANAGER_CODE));
    rows.push({ ...merchant, managerCodeHash });
  }
  return rows;
}

/** Empreintes du code responsable des boutiques de la démo, telles qu'en base. */
async function storedShopCodeHashes(scenario: DemoScenario) {
  const shops = await prisma.merchant.findMany({
    where: { companyId: scenario.companyId, kind: "SHOP" },
    select: { id: true, managerCodeHash: true },
  });
  return new Map(shops.map((shop) => [shop.id, shop.managerCodeHash]));
}

/** Lignes voulues de chaque table, telles qu'elles s'écrivent (code responsable, comptes de connexion). */
async function targetTables(
  scenario: DemoScenario,
  users: Prisma.UserCreateManyInput[],
  shopCodes?: Map<string, string | null>,
): Promise<Record<DemoSyncTableKey, SyncRow[]>> {
  const tables = {} as Record<DemoSyncTableKey, SyncRow[]>;
  for (const { key } of DEMO_SYNC_TABLES) tables[key] = scenario[key as Exclude<DemoSyncTableKey, "users">] as SyncRow[];
  tables.merchants = (await merchantRows(scenario, shopCodes)) as SyncRow[];
  tables.users = users as SyncRow[];
  return tables;
}

/** Réécrit tout : l'entreprise et les comptes de l'environnement sont d'abord effacés. */
async function writeScenario(scenario: DemoScenario, users: Prisma.UserCreateManyInput[]) {
  const emails = scenario.users.map((user) => user.email);
  const tables = await targetTables(scenario, users);
  await prisma.$transaction(
    async (tx) => {
      await tx.company.deleteMany({ where: { id: scenario.companyId } });
      await tx.user.deleteMany({ where: { OR: [{ companyId: scenario.companyId }, { email: { in: emails } }] } });
      await tx.company.createMany({ data: [companyWithHash(scenario) as Prisma.CompanyCreateManyInput] });
      for (const { key, model } of DEMO_SYNC_TABLES) {
        const delegate = (tx as unknown as Record<string, { createMany: (args: { data: SyncRow[] }) => Promise<unknown> }>)[modelInfo(model).delegate]!;
        await insertChunks(tables[key], (data) => delegate.createMany({ data }));
      }
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 10_000 },
  );
}

/**
 * Reconstruit l'environnement `slot` pour la journée de `now`. Renvoie l'identifiant de son entreprise.
 * L'appelant tient l'environnement (état PREPARING) : aucun autre visiteur ne peut l'utiliser pendant ce temps.
 */
export async function provisionDemoEnvironment(slot: number, now = new Date()): Promise<{ companyId: string; ms: number }> {
  const started = Date.now();
  const scenario = buildDemoScenario({ slot, now });
  await writeScenario(scenario, await demoUserRows(scenario));
  return { companyId: scenario.companyId, ms: Date.now() - started };
}

export type DemoSyncResult = {
  companyId: string;
  /** memory : comparé à la journée écrite avant ; database : relu en base ; full : tout réécrit. */
  mode: "memory" | "database" | "full";
  inserted: number;
  deleted: number;
  updated: number;
  ms: number;
};

type Delegate = {
  findMany: (args: unknown) => Promise<SyncRow[]>;
  createMany: (args: { data: SyncRow[] }) => Promise<unknown>;
  deleteMany: (args: unknown) => Promise<unknown>;
};
const delegateOf = (client: unknown, model: string) => (client as Record<string, Delegate>)[modelInfo(model).delegate]!;

/** Lignes en base de chaque table de la démo (comptes : ceux de l'entreprise, et ceux qui portent ses adresses). */
async function readTables(scenario: DemoScenario, fieldsOf: (key: DemoSyncTableKey) => ReturnType<typeof comparedFields>) {
  const emails = scenario.users.map((user) => user.email);
  const current = {} as Record<DemoSyncTableKey, SyncRow[]>;
  for (const { key, model } of DEMO_SYNC_TABLES) {
    const select = Object.fromEntries(fieldsOf(key).map((field) => [field.name, true]));
    const where = key === "users" ? { OR: [{ companyId: scenario.companyId }, { email: { in: emails } }] } : { companyId: scenario.companyId };
    current[key] = await delegateOf(prisma, model).findMany({ where, select });
  }
  return current;
}

/** Une contrainte de la base refuse la synchronisation (donnée inattendue) : la reconstruction complète prend le relais. */
function isConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2003", "P2014", "P2025"].includes(error.code);
}

/**
 * Remet l'environnement `slot` à la journée de `now` en n'écrivant que les différences.
 *
 * `cleanAnchor` : instant pour lequel la démo a été écrite, si personne ne l'a utilisée depuis. La démo en base est
 * alors connue sans la relire (même scénario, même empreinte) ; sinon elle est relue, et tout ce qu'un visiteur a
 * ajouté (commandes, factures, notifications…) est effacé.
 */
export async function syncDemoEnvironment(slot: number, now = new Date(), cleanAnchor: Date | null = null): Promise<DemoSyncResult> {
  const started = Date.now();
  const scenario = buildDemoScenario({ slot, now });
  const company = await prisma.company.findUnique({ where: { id: scenario.companyId }, select: { id: true, settings: true } });
  if (!company) {
    const full = await provisionDemoEnvironment(slot, now);
    return { companyId: full.companyId, mode: "full", inserted: 0, deleted: 0, updated: 0, ms: full.ms };
  }

  const users = await step("comptes", () => demoUserRows(scenario));
  const shopCodes = await storedShopCodeHashes(scenario);
  const target = await targetTables(scenario, users, shopCodes);
  const fields = {} as Record<DemoSyncTableKey, ReturnType<typeof comparedFields>>;
  for (const { key, model } of DEMO_SYNC_TABLES) fields[key] = comparedFields(modelInfo(model), target[key]);

  // Démo écrite pour `cleanAnchor` par ce même code (empreinte identique) : ce qui est en base est connu sans le relire.
  const storedHash = (company.settings as Record<string, unknown> | null)?.[DEMO_SCENARIO_HASH_KEY];
  const before = cleanAnchor ? buildDemoScenario({ slot, now: cleanAnchor }) : null;
  const fromMemory = before !== null && storedHash === demoScenarioHash(before);
  if (!fromMemory && typeof storedHash !== "string") {
    // Démo écrite avant la synchronisation (4 décembre 2026) : tout change de toute façon, la relire ne servirait à rien.
    const full = await step("réécriture complète", () => provisionDemoEnvironment(slot, now));
    return { companyId: full.companyId, mode: "full", inserted: 0, deleted: 0, updated: 0, ms: full.ms };
  }
  const current = fromMemory ? await targetTables(before, users, shopCodes) : await step("relecture", () => readTables(scenario, (key) => fields[key]));

  const diffs = {} as Record<DemoSyncTableKey, TableDiff>;
  let inserted = 0;
  let deleted = 0;
  let updated = 0;
  for (const { key, model } of DEMO_SYNC_TABLES) {
    const complete = (rows: SyncRow[]) => rows.map((row) => completeRow(fields[key], row));
    diffs[key] = diffTable(model, fields[key], complete(current[key]), complete(target[key]));
    inserted += diffs[key].inserts.length;
    deleted += diffs[key].deletes.length;
    updated += diffs[key].updates.length;
  }
  const targetCompany = companyWithHash(scenario);
  const companyInfo = modelInfo("Company");
  const companyFields = comparedFields(companyInfo, [targetCompany]);

  try {
    await prisma.$transaction(
      async (tx) => {
        // Ajouts hors de la journée écrite (factures, notifications, journaux…), d'un visiteur ou d'un traitement
        // planifié : effacés à chaque fois, même pour une démo que personne n'a eue (une seule requête, index par entreprise).
        await step("ajouts hors démo", () => tx.$queryRawUnsafe(extraModelsDeleteSql(), scenario.companyId));
        for (const { key, model } of [...DEMO_SYNC_TABLES].reverse()) {
          const info = modelInfo(model);
          const doomed = diffs[key].deletes.map((row) => sqlRecord(info, fields[key], row));
          for (let i = 0; i < doomed.length; i += UPDATE_CHUNK) {
            const chunk = doomed.slice(i, i + UPDATE_CHUNK);
            await step(`effacement ${model} ×${chunk.length}`, () => tx.$executeRawUnsafe(bulkDeleteSql(info), JSON.stringify(chunk)));
          }
        }
        for (const { key, model } of DEMO_SYNC_TABLES) {
          await insertChunks(diffs[key].inserts, (data) => step(`ajout ${model} ×${data.length}`, () => delegateOf(tx, model).createMany({ data })));
        }
        for (const { key, model } of DEMO_SYNC_TABLES) {
          const info = modelInfo(model);
          const rows = diffs[key].updates.map((row) => sqlRecord(info, fields[key], row));
          for (let i = 0; i < rows.length; i += UPDATE_CHUNK) {
            const chunk = rows.slice(i, i + UPDATE_CHUNK);
            await step(`mise à jour ${model} ×${chunk.length}`, () => tx.$executeRawUnsafe(bulkUpdateSql(info, fields[key]), JSON.stringify(chunk)));
          }
        }
        // Entreprise : réglages remis (noms des laboratoires renommés par un visiteur…) et empreinte du scénario.
        await tx.$executeRawUnsafe(
          bulkUpdateSql(companyInfo, companyFields),
          JSON.stringify([sqlRecord(companyInfo, companyFields, completeRow(companyFields, targetCompany))]),
        );
      },
      { timeout: SYNC_TRANSACTION_TIMEOUT_MS, maxWait: 10_000 },
    );
  } catch (error) {
    if (!isConstraintError(error)) throw error;
    console.error("[demo] synchronisation refusée, reconstruction complète", error);
    const full = await provisionDemoEnvironment(slot, now);
    return { companyId: full.companyId, mode: "full", inserted: 0, deleted: 0, updated: 0, ms: full.ms };
  }
  return { companyId: scenario.companyId, mode: fromMemory ? "memory" : "database", inserted, deleted, updated, ms: Date.now() - started };
}
