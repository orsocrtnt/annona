/**
 * COLIS-2 (BOU-04, LIV-01, décisions de Théo du 31 décembre 2026) : le livreur voit le nombre de colis saisi par la
 * Production et l'Atelier, total et détail ; une commande ne peut pas être marquée préparée sans ce nombre.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { describeOrderAudit } from "../src/domains/order/order-audit";
import { getProductionDay, setOrderPrepared, type ProductionDb } from "../src/domains/production/production.service";
import { orderPackages } from "../src/domains/round/round-rules";
import { fr } from "../src/lib/i18n/fr";
import { preparedSchema } from "../src/lib/validations/order";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
type Family = "BREAD" | "PASTRY";
const NOW = new Date("2026-12-31T04:00:00.000Z");
const NAMES = { production: "Labo boulangerie", atelier: "Labo pâtisserie" };
const LINES = [{ quantityOrdered: 30, quantityDelivered: null }, { quantityOrdered: 6, quantityDelivered: null }];

function fixture(options: { atelier?: boolean } = {}) {
  const line = (id: string, productId: string, quantityOrdered: number) => ({ id, companyId: "A", orderId: "o", productId, quantityOrdered, quantityDelivered: null, preparedAt: null });
  const tables: Record<string, Row[]> = {
    merchant: [{ id: "m", companyId: "A", name: "Dupont", tradeName: null, kind: "CLIENT" }],
    category: [{ id: "pains", companyId: "A", name: "Pains", sortOrder: 0, family: "BREAD" }, { id: "gateaux", companyId: "A", name: "Gâteaux", sortOrder: 1, family: "PASTRY" }],
    product: [
      { id: "baguette", companyId: "A", name: "Baguette", unit: "pièce", categoryId: "pains", sortOrder: 0 },
      { id: "eclair", companyId: "A", name: "Éclair", unit: "pièce", categoryId: "gateaux", sortOrder: 0 },
    ],
    order: [{ id: "o", companyId: "A", reference: "C-1", merchantId: "m", slotId: "s", deliveryDate: new Date("2026-12-31T00:00:00.000Z"), status: "LOCKED", preparedAt: null, notes: null, productionPackages: null, atelierPackages: null }],
    orderLine: [line("pain", "baguette", 30), line("gateau", "eclair", 6)],
    user: [
      { id: "u1", companyId: "A", status: "ACTIVE", role: { systemRole: "BAKER" } },
      { id: "u2", companyId: "A", status: options.atelier === false ? "INACTIVE" : "ACTIVE", role: { systemRole: "PASTRY_CHEF" } },
    ],
    slot: [{ id: "s", companyId: "A", label: "Matin", startTime: "06:00", endTime: "08:00" }],
    productSize: [], stop: [], round: [], auditLog: [],
  };
  const db = createMemoryDb(tables) as unknown as ProductionDb;
  const order = () => tables.order![0]! as { status: "LOCKED" | "PREPARED"; productionPackages: number | null; atelierPackages: number | null };
  const tick = (family: Family, prepared: boolean, packages?: number, companyId = "A") => setOrderPrepared({ companyId, userId: "u" }, "o", prepared, NOW, db, family, packages);
  const sheetPackages = async (family: Family) =>
    (await getProductionDay("A", { date: "2026-12-31", cutoffAt: NOW, closed: true, lockedAt: NOW }, db, family)).sheets[0]!.packages;
  const driver = () => fr.packages(orderPackages(order(), LINES, NAMES));
  return { tables, order, tick, sheetPackages, driver };
}

test("COLIS-2 : sans nombre de colis valable, la commande n'est pas marquée préparée et rien n'est écrit", async () => {
  const { tick, order, tables } = fixture();
  for (const packages of [undefined, 0, -1, 1.5, 51]) await assert.rejects(tick("BREAD", true, packages), { status: 400, code: "PACKAGES_REQUIRED" });
  assert.deepEqual([order().status, order().productionPackages, tables.auditLog!.length], ["LOCKED", null, 0]);
  assert.ok(tables.orderLine!.every((line) => line.preparedAt === null));
  for (const packages of [0, 51, 1.5, "8"]) assert.equal(preparedSchema.safeParse({ prepared: true, packages }).success, false);
});

test("COLIS-2 : commande partagée, 6 colis en Production et 2 à l'Atelier donnent 8 colis au livreur, avec le détail", async () => {
  const { tick, order, sheetPackages, driver, tables } = fixture();
  assert.equal(driver(), "Colis pas encore comptés · 36 articles");
  await tick("BREAD", true, 6);
  assert.equal(driver(), "6 colis (Labo boulangerie 6), préparation en cours · 36 articles");
  await tick("PASTRY", true, 2);
  assert.equal(order().status, "PREPARED");
  assert.equal(driver(), "8 colis (Labo boulangerie 6 + Labo pâtisserie 2) · 36 articles");
  assert.deepEqual([await sheetPackages("BREAD"), await sheetPackages("PASTRY")], [6, 2], "chaque espace relit son nombre");
  assert.deepEqual(describeOrderAudit("PREPARED", null, tables.auditLog![0]!.after), ["Production : produits préparés", "6 colis"]);
});

test("COLIS-2 : décocher efface le nombre de cet espace seulement, qui doit être saisi de nouveau", async () => {
  const { tick, order, driver } = fixture();
  await tick("BREAD", true, 6);
  await tick("PASTRY", true, 2);
  await tick("PASTRY", false);
  assert.deepEqual([order().status, order().productionPackages, order().atelierPackages], ["LOCKED", 6, null]);
  await assert.rejects(tick("PASTRY", true), { code: "PACKAGES_REQUIRED" });
  await tick("PASTRY", true, 3);
  assert.match(driver(), /^9 colis /);
});

test("COLIS-2 : un seul espace répond de toute la commande, un seul nombre et pas de détail", async () => {
  const { tick, order, driver } = fixture({ atelier: false });
  order().atelierPackages = 4; // ancien compte, avant la désactivation du compte Atelier
  await tick("BREAD", true, 8);
  assert.deepEqual([order().status, order().productionPackages, order().atelierPackages], ["PREPARED", 8, null]);
  assert.equal(driver(), "8 colis · 36 articles");
});

test("COLIS-2 : une commande préparée avant cette règle garde l'estimation, un colis par produit", () => {
  assert.equal(fr.packages(orderPackages({ status: "DELIVERED", productionPackages: null, atelierPackages: null }, LINES, NAMES)), "2 colis · 36 articles");
  // Copie hors réseau du livreur, enregistrée par une version précédente.
  assert.equal(fr.packages({ packages: 2, items: 36 }), "2 colis · 36 articles");
});

test("COLIS-2, PLA-01 : une autre entreprise ne peut pas écrire ce nombre", async () => {
  const { tick, order } = fixture();
  await assert.rejects(tick("BREAD", true, 6, "B"), { status: 404 });
  assert.equal(order().productionPackages, null);
});
