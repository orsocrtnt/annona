/** LOT2-SUITES (BOU-05, décision de Théo du 30 décembre 2026) : une case « préparée » par espace de production. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { describeOrderAudit } from "../src/domains/order/order-audit";
import { getProductionDay, reportShortage, setOrderPrepared, type ProductionDb } from "../src/domains/production/production.service";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const NOW = new Date("2026-11-20T04:00:00.000Z");
const ACTOR = { companyId: "A", userId: "u" };

function fixture(options: { atelier?: boolean; status?: string } = {}) {
  const line = (id: string, productId: string, quantityOrdered: number) => ({ id, companyId: "A", orderId: "o", productId, quantityOrdered, quantityDelivered: null, preparedAt: null });
  const tables: Record<string, Row[]> = {
    merchant: [{ id: "m", companyId: "A", name: "Dupont", tradeName: null, kind: "CLIENT" }],
    category: [{ id: "pains", companyId: "A", name: "Pains", sortOrder: 0, family: "BREAD" }, { id: "gateaux", companyId: "A", name: "Gâteaux", sortOrder: 1, family: "PASTRY" }],
    product: [
      { id: "baguette", companyId: "A", name: "Baguette", unit: "pièce", categoryId: "pains", sortOrder: 0 },
      { id: "eclair", companyId: "A", name: "Éclair", unit: "pièce", categoryId: "gateaux", sortOrder: 0 },
    ],
    order: [{ id: "o", companyId: "A", reference: "C-1", merchantId: "m", slotId: "s", deliveryDate: new Date("2026-11-20T00:00:00.000Z"), status: options.status ?? "LOCKED", preparedAt: null, notes: null }],
    orderLine: [line("pain", "baguette", 30), line("gateau", "eclair", 6)],
    user: [
      { id: "u1", companyId: "A", status: "ACTIVE", role: { systemRole: "BAKER" } },
      { id: "u2", companyId: "A", status: options.atelier === false ? "INACTIVE" : "ACTIVE", role: { systemRole: "PASTRY_CHEF" } },
    ],
    slot: [{ id: "s", companyId: "A", label: "Matin", startTime: "06:00", endTime: "08:00" }],
    productSize: [], stop: [], round: [], auditLog: [],
  };
  const db = createMemoryDb(tables) as unknown as ProductionDb;
  const tick = (family: "BREAD" | "PASTRY", prepared: boolean) => setOrderPrepared(ACTOR, "o", prepared, NOW, db, family, prepared ? 1 : undefined);
  const sheet = async (family: "BREAD" | "PASTRY") => {
    const day = await getProductionDay("A", { date: "2026-11-20", cutoffAt: NOW, closed: true, lockedAt: NOW }, db, family);
    return [day.sheets[0]!.prepared, day.sheets[0]!.waitingOtherSpace];
  };
  return { tables, db, tick, sheet, order: () => tables.order![0]!, line: (id: string) => tables.orderLine!.find((row) => row.id === id)! };
}

test("BOU-05 : la commande est préparée quand les deux espaces ont coché, pas avant", async () => {
  const { tick, sheet, order, line, tables } = fixture();
  assert.equal((await tick("BREAD", true)).status, "LOCKED");
  assert.deepEqual([line("pain").quantityDelivered, line("gateau").quantityDelivered], [30, null], "le pain seulement");
  assert.deepEqual([await sheet("BREAD"), await sheet("PASTRY")], [[true, true], [false, false]]);
  await tick("BREAD", true);
  assert.equal(tables.auditLog!.length, 1, "recocher est sans effet");
  assert.equal((await tick("PASTRY", true)).status, "PREPARED");
  assert.equal((order().preparedAt as Date).toISOString(), NOW.toISOString());
  assert.deepEqual([await sheet("BREAD"), await sheet("PASTRY")], [[true, false], [true, false]]);
  assert.deepEqual(tables.auditLog!.map((row) => describeOrderAudit(row.action as string, row.before, row.after)[0]), ["Production : produits préparés", "Atelier : produits préparés"]);
});

test("BOU-05 : décocher un espace laisse la case de l'autre, y compris sur une commande préparée avant les cases par espace", async () => {
  for (const old of [false, true]) {
    const { tick, sheet, order, line } = fixture(old ? { status: "PREPARED" } : {});
    if (!old) for (const family of ["BREAD", "PASTRY"] as const) await tick(family, true);
    assert.equal((await tick("PASTRY", false)).status, "LOCKED");
    assert.equal(order().preparedAt, null);
    assert.equal(line("gateau").quantityDelivered, null);
    assert.deepEqual([await sheet("BREAD"), await sheet("PASTRY")], [[true, true], [false, false]], old ? "ancienne commande" : "nouvelle commande");
  }
});

test("BOU-06 : un manquant ne coche rien, reste après la case, et chaque espace ne touche que ses produits", async () => {
  const { db, tick, sheet, line } = fixture();
  await reportShortage(ACTOR, "gateau", 4, NOW, db, "PASTRY");
  assert.deepEqual(await sheet("PASTRY"), [false, false], "signaler un manquant n'est pas terminer");
  await tick("PASTRY", true);
  assert.equal(line("gateau").quantityDelivered, 4);
  await assert.rejects(reportShortage(ACTOR, "pain", 10, NOW, db, "PASTRY"), { status: 404 });
  await assert.rejects(setOrderPrepared({ ...ACTOR, companyId: "B" }, "o", true, NOW, db, "PASTRY"), { status: 404 }, "PLA-01");
});

test("BOU-05 : sans compte Atelier actif, la case de la Production vaut pour toute la commande", async () => {
  const { tick, line } = fixture({ atelier: false });
  assert.equal((await tick("BREAD", true)).status, "PREPARED");
  assert.deepEqual([line("pain").quantityDelivered, line("gateau").quantityDelivered], [30, 6]);
});

test("BOU-05 : l'espace vient du rôle de la session, jamais de la requête", () => {
  const source = readFileSync("src/lib/api/tenant-auth.ts", "utf8");
  const guard = source.slice(source.indexOf("export async function requireProductionSpace"), source.indexOf("/** Utilisateur de l'entreprise ayant la permission"));
  assert.match(guard, /requireCompanyRole\(\["BAKER", "PASTRY_CHEF"\], "production:read"\)/);
  assert.match(guard, /!atelier && !guard\.actor\.permissions\.includes\("production:update"\)/);
  assert.match(guard, /systemRole === "PASTRY_CHEF"/);
});
