/**
 * CADENCIER-1 (décision de Théo du 1er décembre 2026) : pour chaque point de vente et chaque produit, l'écran des
 * envois suggère une quantité tirée des ventes des mêmes jours de la semaine des dernières semaines (clôture du soir,
 * lot 2 demande 7). Le laboratoire garde la main : rien n'est enregistré d'office (lot 2, demande 5).
 * Chiffres de Théo : environ 390 baguettes vendues par jour dans une boutique, 8 à 15 pièces par gâteau.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { getShipmentDay, type ShipmentDb } from "../src/domains/shop/shipment.service";
import { suggestShipment, suggestionDays } from "../src/domains/shop/shipment-suggestion";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const MONDAY = "2026-12-07";

test("CADENCIER-1 : on regarde le même jour de la semaine, les 4 semaines précédentes", () => {
  assert.deepEqual(suggestionDays(MONDAY), ["2026-11-30", "2026-11-23", "2026-11-16", "2026-11-09"]);
});

test("CADENCIER-1 : moyenne arrondie des ventes des mêmes jours ; autres jours et semaines plus anciennes ignorés", () => {
  const closes = [
    { productId: "baguette", date: "2026-11-30", sold: 390 },
    { productId: "baguette", date: "2026-11-23", sold: 400 },
    { productId: "baguette", date: "2026-11-16", sold: 380 },
    { productId: "baguette", date: "2026-11-09", sold: 391 },
    { productId: "baguette", date: "2026-12-01", sold: 900 }, // mardi : autre jour de la semaine
    { productId: "baguette", date: "2026-11-02", sold: 0 }, // cinq semaines avant : trop ancien
    { productId: "eclair", date: "2026-11-30", sold: 12 },
    { productId: "eclair", date: "2026-11-23", sold: 9 },
  ];
  assert.deepEqual(suggestShipment(MONDAY, closes), [
    { productId: "baguette", quantity: 390, days: 4 },
    { productId: "eclair", quantity: 11, days: 2 }, // 10,5 arrondi ; les lundis sans clôture ne comptent pas comme zéro
  ]);
});

test("CADENCIER-1 : sans clôture sur ces jours-là, aucune suggestion", () => {
  assert.deepEqual(suggestShipment(MONDAY, [{ productId: "baguette", date: "2026-12-01", sold: 390 }]), []);
  assert.deepEqual(suggestShipment(MONDAY, []), []);
});

function fixture() {
  const close = (shopId: string, productId: string, date: string, sold: number): Row => ({
    id: `${shopId}-${productId}-${date}`, companyId: "A", shopId, productId, date: new Date(`${date}T00:00:00.000Z`), sold,
  });
  const tables: Record<string, Row[]> = {
    company: [{ id: "A", timezone: "Europe/Paris" }],
    deliveryZone: [{ id: "z", companyId: "A", name: "Centre" }],
    slot: [{ id: "sMatin", companyId: "A", zoneId: "z", period: "MORNING", active: true }],
    merchant: [
      { id: "centre", companyId: "A", kind: "SHOP", name: "Centre-ville", active: true, zoneId: "z" },
      { id: "paul", companyId: "A", kind: "SHOP", name: "Saint-Paul", active: true, zoneId: "z" },
    ],
    category: [
      { id: "catPat", companyId: "A", name: "Pâtisseries individuelles", sortOrder: 0, active: true, family: "PASTRY" },
      { id: "catPain", companyId: "A", name: "Pains", sortOrder: 1, active: true, family: "BREAD" },
    ],
    product: [
      { id: "eclair", companyId: "A", categoryId: "catPat", name: "Éclair", unit: "pièce", sortOrder: 0, active: true, pastryFormat: "SMALL" },
      { id: "baguette", companyId: "A", categoryId: "catPain", name: "Baguette", unit: "pièce", sortOrder: 0, active: true, pastryFormat: null },
    ],
    order: [],
    orderLine: [],
    stop: [],
    round: [],
    shopDayClose: [
      close("centre", "baguette", "2026-11-30", 390),
      close("centre", "baguette", "2026-11-23", 390),
      close("centre", "eclair", "2026-11-30", 8),
      close("centre", "eclair", "2026-11-23", 15),
      close("paul", "baguette", "2026-11-30", 120),
      { ...close("centre", "baguette", "2026-11-30", 999), companyId: "B", id: "autre-entreprise" },
    ],
  };
  return createMemoryDb(tables) as unknown as ShipmentDb;
}

test("CADENCIER-1 : chaque point de vente a ses suggestions, et chaque laboratoire ne voit que ses produits", async () => {
  const db = fixture();
  const bread = await getShipmentDay("A", "BREAD", MONDAY, db);
  const byShop = Object.fromEntries(bread.shops.map((shop) => [shop.name, shop.suggestions]));
  assert.deepEqual(byShop, {
    "Centre-ville": [{ productId: "baguette", quantity: 390, days: 2 }],
    "Saint-Paul": [{ productId: "baguette", quantity: 120, days: 1 }],
  });
  const pastry = await getShipmentDay("A", "PASTRY", MONDAY, db);
  assert.deepEqual(pastry.shops.find((shop) => shop.name === "Centre-ville")!.suggestions, [{ productId: "eclair", quantity: 12, days: 2 }]);
  // Une suggestion n'est pas un envoi : rien n'est enregistré.
  assert.deepEqual(pastry.shops.map((shop) => shop.lines), [[], []]);
});
