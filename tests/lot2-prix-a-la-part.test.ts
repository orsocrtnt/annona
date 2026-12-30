/**
 * LOT2-SUITES (demande de Théo du 30 décembre 2026, RG-05) : prix à la part d'un produit à tailles, le même pour tous
 * les clients, et prix à la part propre à un client. Exemple de Théo : fraisier à 5 €, 4,50 € pour le restaurant Dupont.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createProduct, deleteMerchantPrice, listMerchantPrices, updateProduct, upsertMerchantPrice, type CatalogDb } from "../src/domains/catalog/catalog.service";
import { updatePastryProduct } from "../src/domains/catalog/lab-catalog.service";
import { cakeSizePrice } from "../src/domains/catalog/pricing";
import { createPromotion } from "../src/domains/catalog/promotion.service";
import { getMerchantOrder, saveMerchantOrder, type OrderDb } from "../src/domains/order/merchant-order.service";
import { createProductSchema } from "../src/lib/validations/catalog";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const NOW = new Date("2026-11-19T10:00:00.000Z");

function fixture() {
  const tables: Record<string, Row[]> = {
    company: [{ id: "A", cutoffTime: "17:00", timezone: "Europe/Paris" }],
    merchant: ["dupont", "martin"].map((id) => ({ id, companyId: "A", name: id, tradeName: null, active: true, zoneId: "z", kind: "CLIENT" })),
    slot: [{ id: "s", companyId: "A", zoneId: "z", period: "MORNING", label: "Matin", startTime: "06:00", endTime: "08:00", active: true }],
    deliveryZone: [{ id: "z", companyId: "A", name: "Sud", active: true }],
    category: [{ id: "cat", companyId: "A", name: "Gâteaux", active: true, family: "PASTRY", sortOrder: 0 }],
    product: [], productSize: [], merchantPrice: [], promotion: [], promotionMerchant: [], order: [], orderLine: [], cakeOrder: [],
    recurringOrder: [], recurringOrderLine: [], round: [], stop: [], auditLog: [],
  };
  const find = (rows: Row[] | undefined, id: unknown) => (rows ?? []).find((row) => row.id === id);
  const db = createMemoryDb(tables, {
    decorate: {
      product: (row, all) => ({
        category: find(all.category, row.categoryId),
        _count: { merchantPrices: (all.merchantPrice ?? []).filter((price) => price.productId === row.id).length },
      }),
      merchantPrice: (row, all) => ({ merchant: find(all.merchant, row.merchantId), product: find(all.product, row.productId) }),
    },
  });
  return { tables, db: db as unknown as CatalogDb };
}

const FRAISIER = {
  name: "Fraisier", categoryId: "cat", unit: "gâteau", basePriceCents: 500, vatRateBasisPoints: 550, active: true,
  pastryFormat: "LARGE" as const, sizes: [{ servings: 4 }, { servings: 10 }], recipe: null, shelfLifeDays: 1,
};
const prices = (row: { sizes: Array<{ servings: number; restaurantPriceCents: number | null }> }) => row.sizes.map((size) => [size.servings, size.restaurantPriceCents]);

async function orderedPrice(db: CatalogDb, tables: Record<string, Row[]>, merchantId: string, productId: string, servings: number) {
  const sizeId = tables.productSize!.find((size) => size.productId === productId && size.servings === servings)!.id as string;
  const actor = { companyId: "A", merchantId, userId: "u" };
  const { order } = await saveMerchantOrder(actor, { deliveryDate: "2026-11-20", slotId: "s", lines: [{ productId, sizeId, quantity: 1 }] }, NOW, db as unknown as OrderDb);
  const detail = await getMerchantOrder(actor, order.id, NOW, db as unknown as OrderDb);
  return [tables.orderLine!.find((line) => line.orderId === order.id)!.unitPriceFrozenCents, detail.lines[0]!.currentUnitPriceCents];
}

test("Prix à la part : 5 € la part donne 20 € le 4 parts et 50 € le 10 parts ; le changer change toutes les tailles", async () => {
  const { db } = fixture();
  assert.equal(createProductSchema.safeParse(FRAISIER).success, true);
  const created = await createProduct("A", createProductSchema.parse(FRAISIER), db);
  assert.deepEqual(prices(created), [[4, 2000], [10, 5000]]);
  assert.equal(created.missingRestaurantPrice, false);
  assert.deepEqual(prices(await updateProduct("A", created.id, { basePriceCents: 600 }, db)), [[4, 2400], [10, 6000]]);
  assert.deepEqual(prices(await updateProduct("A", created.id, { basePriceCents: null }, db)), [[4, null], [10, null]], "effacé : à saisir");
});

test("RG-05 : Dupont à 4,50 € la part paie 18 € le 4 parts et 45 € le 10 parts ; les autres clients ne changent pas", async () => {
  const { db, tables } = fixture();
  const cake = await createProduct("A", createProductSchema.parse(FRAISIER), db);
  const special = await upsertMerchantPrice("A", { merchantId: "dupont", productId: cake.id, priceCents: 450 }, db);
  assert.deepEqual((await listMerchantPrices("A", { merchantId: "dupont" }, db)).map((row) => [row.productName, row.priceCents, row.basePriceCents, row.perPart]), [["Fraisier", 450, 500, true]]);
  assert.deepEqual(await orderedPrice(db, tables, "dupont", cake.id, 4), [1800, 1800]);
  assert.deepEqual(await orderedPrice(db, tables, "martin", cake.id, 4), [2000, 2000]);
  tables.order = [];
  tables.orderLine = [];
  assert.deepEqual(await orderedPrice(db, tables, "dupont", cake.id, 10), [4500, 4500]);
  await deleteMerchantPrice("A", special.id, db);
  assert.deepEqual(await orderedPrice(db, tables, "dupont", cake.id, 4), [2000, 2000], "prix retiré : prix de tous");
});

test("Un gâteau d'avant garde ses prix par taille tant que le prix à la part n'est pas saisi", async () => {
  const { db } = fixture();
  const old = await createProduct("A", { ...createProductSchema.parse(FRAISIER), basePriceCents: null, sizes: [{ servings: 6, restaurantPriceCents: 2400 }, { servings: 10, restaurantPriceCents: 3500 }] }, db);
  assert.equal(cakeSizePrice({ servings: 6, restaurantPriceCents: 2400 }, null), 2400);
  assert.deepEqual(prices(await updateProduct("A", old.id, { basePriceCents: null, sizes: [{ servings: 6 }, { servings: 10 }] }, db)), [[6, 2400], [10, 3500]]);
  await assert.rejects(upsertMerchantPrice("A", { merchantId: "dupont", productId: old.id, priceCents: 450 }, db), { code: "PART_PRICE_MISSING" });
  assert.deepEqual(prices(await updateProduct("A", old.id, { basePriceCents: 400 }, db)), [[6, 2400], [10, 4000]]);
});

test("Le pâtissier ajoute une taille : elle prend le prix à la part ; changer de format retire les prix devenus faux", async () => {
  const { db, tables } = fixture();
  const cake = await createProduct("A", createProductSchema.parse(FRAISIER), db);
  assert.deepEqual(prices(await updatePastryProduct("A", cake.id, { servings: [4, 6, 10] }, db)), [[4, 2000], [6, 3000], [10, 5000]]);
  await upsertMerchantPrice("A", { merchantId: "dupont", productId: cake.id, priceCents: 450 }, db);
  const small = await updatePastryProduct("A", cake.id, { pastryFormat: "SMALL" }, db);
  assert.deepEqual([small.basePriceCents, small.sizes.length, tables.merchantPrice!.length], [null, 0, 0]);
});

test("Un prix à la part et un prix par taille ne se mélangent pas ; pas de promotion sur un produit à tailles", async () => {
  assert.equal(createProductSchema.safeParse({ ...FRAISIER, sizes: [{ servings: 4, restaurantPriceCents: 1900 }] }).success, false);
  const { db } = fixture();
  const cake = await createProduct("A", createProductSchema.parse(FRAISIER), db);
  await assert.rejects(
    createPromotion({ companyId: "A", userId: "u" }, { productId: cake.id, promoPriceCents: 300, endsOn: "2026-11-30", allMerchants: true } as never, NOW, db as never),
    { code: "PRODUCT_WITH_SIZES" }
  );
});
