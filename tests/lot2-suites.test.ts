/**
 * LOT2-SUITES (30 décembre 2026) — petits restes du lot 2 : clôture d'un jour passé (demande 7), trois parties du
 * total à produire (demande 2), code responsable sans bloquer le serveur (demande 4), points de vente et stock pour
 * le super-administrateur (PLA-02, tableau des droits).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createCompanyShop, getCompanyShops, type CompanyShopsDb } from "../src/domains/admin/company-shops.service";
import { computeProductionTotals, getProductionDay, type ProductionDb } from "../src/domains/production/production.service";
import { hashManagerCode, managerCodeMatches } from "../src/domains/shop/shop-prices.service";
import { closeDay, getShopStock, type ShopStockDb } from "../src/domains/shop/shop-stock.service";
import { allOptions } from "../src/domains/company/plan";
import { fr } from "../src/lib/i18n/fr";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
const LUNDI = "2026-11-23";
const MARDI = "2026-11-24";
const MERCREDI = "2026-11-25";
const NOW = new Date(`${MERCREDI}T19:00:00.000Z`);
const SELLER = { companyId: "A", userId: "vendeuse", shopId: "centre" };

function stockFixture() {
  const tables: Record<string, Row[]> = {
    company: [{ id: "A", timezone: "Europe/Paris" }],
    merchant: [
      { id: "centre", companyId: "A", kind: "SHOP", name: "Centre-ville" },
      { id: "gare", companyId: "A", kind: "SHOP", name: "Gare" },
    ],
    category: [{ id: "cat", companyId: "A", name: "Pâtisseries", family: "PASTRY", sortOrder: 0 }],
    product: [{ id: "eclair", companyId: "A", categoryId: "cat", name: "Éclair", unit: "pièce", shelfLifeDays: 5 }],
    order: [],
    orderLine: [],
    shopStockLot: [{ id: "lot", companyId: "A", shopId: "centre", productId: "eclair", receivedOn: day(LUNDI), lastSaleDay: day("2026-11-27"), quantity: 10, initialQuantity: 10 }],
    shopDayClose: [],
    auditLog: [],
  };
  return { tables, db: createMemoryDb(tables) as unknown as ShopStockDb };
}
const close = (db: ShopStockDb, date: string, remaining: number) =>
  closeDay(SELLER, { date, entries: [{ productId: "eclair", remaining, damaged: 0 }] }, { db, now: NOW });

test("LOT2-SUITES (demande 7) : un jour oublié se clôture tant qu'aucun jour suivant ne l'est, avec un stock juste", async () => {
  const { tables, db } = stockFixture();
  assert.equal((await close(db, LUNDI, 7))[0]!.sold, 3, "lundi clôturé en retard, mercredi");
  assert.equal((await close(db, MARDI, 5))[0]!.sold, 2);
  assert.equal(tables.shopStockLot![0]!.quantity, 5);
});

test("LOT2-SUITES (demande 7) : jour suivant déjà clôturé, la clôture du jour oublié est refusée sans rien écrire", async () => {
  const { tables, db } = stockFixture();
  await close(db, MARDI, 5);
  await assert.rejects(close(db, LUNDI, 4), { status: 409, code: "LATER_DAY_CLOSED" });
  assert.equal(tables.shopStockLot![0]!.quantity, 5, "le stock de mardi soir n'est pas modifié");
  assert.equal(tables.shopDayClose!.length, 1);
  // Les autres points de vente ne comptent pas.
  tables.shopDayClose!.push({ id: "g", companyId: "A", shopId: "gare", productId: "eclair", date: day("2026-11-26") });
  assert.equal((await close(db, MERCREDI, 1))[0]!.sold, 4);
});

test("LOT2-SUITES (demande 2) : total à produire en trois parties, clients, points de vente et particuliers", async () => {
  const tables: Record<string, Row[]> = {
    merchant: [
      { id: "centre", companyId: "A", kind: "SHOP", name: "Centre-ville", tradeName: null },
      { id: "resto", companyId: "A", kind: "CLIENT", name: "Bistrot", tradeName: null },
    ],
    category: [{ id: "cat", companyId: "A", name: "Gâteaux", family: "PASTRY", sortOrder: 0 }],
    product: [{ id: "castel", companyId: "A", categoryId: "cat", name: "Castel", unit: "pièce", sortOrder: 0, allergens: [], allergensDeclared: true }],
    productSize: [],
    slot: [],
    round: [],
    stop: [],
    cakeOrder: [],
    order: [
      { id: "envoi", companyId: "A", merchantId: "centre", slotId: "s", status: "LOCKED", deliveryDate: day(MARDI), reference: "E", notes: null },
      { id: "cmd", companyId: "A", merchantId: "resto", slotId: "s", status: "LOCKED", deliveryDate: day(MARDI), reference: "C", notes: null },
    ],
    orderLine: [
      { id: "l1", companyId: "A", orderId: "envoi", productId: "castel", quantityOrdered: 4, cakeOrderId: null },
      { id: "l2", companyId: "A", orderId: "envoi", productId: "castel", quantityOrdered: 1, cakeOrderId: "gateau" },
      { id: "l3", companyId: "A", orderId: "cmd", productId: "castel", quantityOrdered: 2, cakeOrderId: null },
    ],
  };
  const db = createMemoryDb(tables) as unknown as ProductionDb;
  const view = await getProductionDay("A", { date: MARDI, cutoffAt: NOW, closed: false, lockedAt: null }, db, "PASTRY");
  const castel = view.totals[0]!.products[0]!;
  assert.deepEqual([castel.quantity, castel.shopQuantity, castel.privateQuantity], [7, 4, 1], "le reste, 2, est pour les clients");
  assert.equal(fr.production.split({ clients: 2, shops: 4, privates: 1 }), "Clients : 2 · Points de vente : 4 · Particuliers : 1");
  assert.equal(fr.production.split({ clients: 0, shops: 4, privates: 0 }), "Points de vente : 4", "une partie vide n'est pas affichée");
  // Clients seulement : aucune part signalée.
  const plain = computeProductionTotals([{ productId: "castel", quantityOrdered: 2, orderId: "cmd" }], tables.product as never, tables.category as never)[0]!.products[0]!;
  assert.deepEqual([plain.shopQuantity, plain.privateQuantity], [undefined, undefined]);
});

test("LOT2-SUITES (demande 4) : le code responsable se calcule sans bloquer le serveur", async () => {
  const stored = await hashManagerCode("4821");
  assert.deepEqual([await managerCodeMatches("4821", stored), await managerCodeMatches("4822", stored), await managerCodeMatches("4821", null)], [true, false, false]);
  assert.doesNotMatch(readFileSync("src/domains/shop/shop-prices.service.ts", "utf8"), /scryptSync/);
});

const INPUT = { name: "Marché", address: "1 place du Marché", postalCode: "75011", city: "Paris", zoneId: "zA", managerCode: "4821" };
function platformFixture() {
  const plan = (shops: boolean) => ({ plan: { tier: "start", options: { ...allOptions(true), shops } } });
  const tables: Record<string, Row[]> = {
    company: [
      { id: "A", timezone: "Europe/Paris", settings: plan(true) },
      { id: "B", timezone: "Europe/Paris", settings: plan(false) },
    ],
    merchant: [
      { id: "centre", companyId: "A", kind: "SHOP", name: "Centre-ville", address: "2 rue A", zoneId: "zA", active: true },
      { id: "client", companyId: "A", kind: "CLIENT", name: "Bistrot", active: true },
      { id: "autre", companyId: "B", kind: "SHOP", name: "Boutique B", address: "3 rue B", zoneId: "zB", active: true },
    ],
    deliveryZone: [
      { id: "zA", companyId: "A", name: "Sud", active: true },
      { id: "zB", companyId: "B", name: "Nord", active: true },
    ],
    user: [{ id: "v", companyId: "A", merchantId: "centre", firstName: "Vera", lastName: "Privée", email: "vera@example.com", status: "ACTIVE" }],
    auditLog: [],
    shopStockLot: [{ id: "lB", companyId: "B", shopId: "autre", productId: "p", receivedOn: day(MARDI), lastSaleDay: day(MERCREDI), quantity: 3 }],
    shopDayClose: [],
    order: [],
    orderLine: [],
    product: [],
    category: [],
  };
  const db = createMemoryDb(tables) as unknown as CompanyShopsDb;
  // Le filtre sur la relation `role` n'est pas simulé par la base en mémoire : seule vendeuse de la table.
  db.user.findMany = (async ({ where }: { where: { companyId: string } }) => tables.user!.filter((user) => user.companyId === where.companyId)) as never;
  return { tables, db };
}

test("LOT2-SUITES (PLA-02) : le super-administrateur voit et crée les points de vente de l'entreprise choisie seulement", async () => {
  const { tables, db } = platformFixture();
  const before = await getCompanyShops("A", db);
  assert.deepEqual(before.shops.map((shop) => shop.name), ["Centre-ville"], "ni le client, ni l'autre entreprise");
  assert.deepEqual(before.zones.map((zone) => zone.id), ["zA"]);
  assert.doesNotMatch(JSON.stringify(before), /vera@example\.com|Privée|managerCode/, "ni compte nominatif, ni code");
  const created = await createCompanyShop({ companyId: "A", userId: "super" }, INPUT, db);
  const row = tables.merchant!.find((merchant) => merchant.id === created.id)!;
  assert.deepEqual([row.companyId, row.kind, row.zoneId], ["A", "SHOP", "zA"]);
  assert.equal(await managerCodeMatches("4821", String(row.managerCodeHash)), true);
  assert.deepEqual(tables.auditLog!.map((entry) => [entry.companyId, entry.actorId, entry.action]), [["A", "super", "CREATE"]]);
  await assert.rejects(createCompanyShop({ companyId: "A", userId: "super" }, { ...INPUT, zoneId: "zB" }, db), "tournée d'une autre entreprise");
  await assert.rejects(createCompanyShop({ companyId: "B", userId: "super" }, { ...INPUT, zoneId: "zB" }, db), { status: 403, code: "OPTION_NOT_INCLUDED" });
  await assert.rejects(getCompanyShops("inconnue", db), { status: 404 });
  assert.equal(tables.merchant!.length, 4, "une seule création");
});

test("LOT2-SUITES (PLA-02, demande 8) : le stock lu par la plateforme reste celui de l'entreprise choisie", async () => {
  const { db } = platformFixture();
  const stockDb = db as unknown as ShopStockDb;
  assert.deepEqual((await getShopStock("A", {}, { db: stockDb, now: NOW })).rows, []);
  await assert.rejects(getShopStock("A", { shopId: "autre" }, { db: stockDb, now: NOW }), { status: 404 });
  await assert.rejects(getShopStock("inconnue", {}, { db: stockDb, now: NOW }), { status: 404 });
});
