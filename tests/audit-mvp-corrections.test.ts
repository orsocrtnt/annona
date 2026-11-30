/**
 * AUDIT-MVP (30 novembre 2026) : corrections des constats de l'audit du MVP.
 * B2 (RG-04, RG-05), I1 et I2 (RG-01), I3 (BOU-01, ADM-04), S1 et S2 (PLA-01, sécurité de la démo).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ensureDateLocked, ensureDueDatesLocked, lockDeliveryDate, type LockDb } from "../src/domains/order/order-lock.service";
import { cancelMerchantOrder, saveMerchantOrder, type OrderDb } from "../src/domains/order/merchant-order.service";
import { straightLineSeconds } from "../src/lib/dispatch/travel-time";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const PARIS = "Europe/Paris";
const at = (iso: string) => new Date(iso);
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
const J = "2026-11-10"; // mardi : heure limite lundi 9 novembre à 17:00 Paris = 16:00 UTC
const BEFORE = at("2026-11-09T15:59:00.000Z");
const CUTOFF = at("2026-11-09T16:00:00.000Z");
const travelMatrix = async () => ({ seconds: straightLineSeconds, approximate: true });
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

function fixture() {
  const tables: Record<string, Row[]> = {
    company: [{ id: "A", status: "ACTIVE", cutoffTime: "17:00", timezone: PARIS, depotLatitude: 48.8547, depotLongitude: 2.3725 }],
    merchant: [
      { id: "A1", companyId: "A", name: "Café A1", tradeName: null, active: true, zoneId: "zA", latitude: 48.86, longitude: 2.35 },
      { id: "A2", companyId: "A", name: "Bistrot A2", tradeName: null, active: true, zoneId: "zA", latitude: 48.87, longitude: 2.36 },
    ],
    deliveryZone: [{ id: "zA", companyId: "A", name: "Sud", active: true }],
    slot: [{ id: "s6", companyId: "A", zoneId: "zA", period: "MORNING", label: null, startTime: "06:00", endTime: "07:00", active: true, sortOrder: 1 }],
    category: [{ id: "catA", companyId: "A", name: "Pains", sortOrder: 1, active: true }],
    product: [
      { id: "baguette", companyId: "A", categoryId: "catA", name: "Baguette", unit: "pièce", basePriceCents: 110, vatRateBasisPoints: 550, active: true, sortOrder: 1, photoUrl: null, pastryFormat: null },
      // Lot 2, demande 4 : produit réservé aux points de vente (aucun prix restaurant).
      { id: "boutique", companyId: "A", categoryId: "catA", name: "Tradition boutique", unit: "pièce", basePriceCents: null, vatRateBasisPoints: 550, active: true, sortOrder: 2, photoUrl: null, pastryFormat: null },
      { id: "castel", companyId: "A", categoryId: "catA", name: "Castel", unit: "gâteau", basePriceCents: 2500, vatRateBasisPoints: 550, active: true, sortOrder: 3, photoUrl: null, pastryFormat: "LARGE" },
    ],
    merchantPrice: [],
    promotion: [],
    promotionMerchant: [],
    recurringOrder: [{ id: "rA2", companyId: "A", merchantId: "A2", slotId: "s6", weekdays: [1, 2, 3, 4, 5, 6, 7], active: true, createdAt: new Date(1) }],
    recurringOrderLine: [
      { id: "rl1", companyId: "A", recurringOrderId: "rA2", productId: "baguette", quantity: 20 },
      { id: "rl2", companyId: "A", recurringOrderId: "rA2", productId: "boutique", quantity: 6 },
      { id: "rl3", companyId: "A", recurringOrderId: "rA2", productId: "castel", quantity: 1 },
    ],
    order: [],
    orderLine: [],
    round: [],
    stop: [],
    auditLog: [],
  };
  const db = createMemoryDb(tables, {
    decorate: {
      product: (row, all) => ({ category: { active: Boolean((all.category ?? []).find((category) => category.id === row.categoryId)?.active) } }),
    },
  });
  return { db, tables };
}

const rows = (tables: Record<string, Row[]>, model: string, where: Row = {}) =>
  (tables[model] ?? []).filter((row) => Object.entries(where).every(([key, value]) => row[key] === value));
const A1 = { companyId: "A", merchantId: "A1", userId: "uA1" };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("AUDIT-MVP B2 (RG-04, RG-05) : la récurrente ne génère jamais un produit sans prix restaurant ni un gros gâteau", async () => {
  const { db, tables } = fixture();
  const summary = await lockDeliveryDate("A", J, { now: CUTOFF, db: db as unknown as LockDb, travelMatrix });
  assert.equal(summary.recurringGenerated, 1);
  const generated = rows(tables, "order", { merchantId: "A2" })[0]!;
  assert.deepEqual(
    rows(tables, "orderLine", { orderId: generated.id }).map((line) => [line.productId, line.unitPriceFrozenCents]),
    [["baguette", 110]],
    "seule la baguette, au prix figé : la commande reste facturable"
  );
  assert.equal(summary.linesWithoutPrice, 0);
});

test("AUDIT-MVP B2 : une ligne verrouillée sans prix est comptée (le cron la signale au lieu de la taire)", async () => {
  const { db, tables } = fixture();
  tables.recurringOrder = [];
  // Prix restaurant retiré après la commande : la ligne ne peut pas se figer.
  tables.order!.push({ id: "oA1", companyId: "A", merchantId: "A1", reference: "C-A1", deliveryDate: day(J), slotId: "s6", status: "VALIDATED", origin: "MANUAL", notes: null, lockedAt: null });
  tables.orderLine!.push({ id: "l1", companyId: "A", orderId: "oA1", productId: "boutique", quantityOrdered: 4, quantityDelivered: null, unitPriceFrozenCents: null, variantKey: "", createdAt: new Date(1) });
  const summary = await lockDeliveryDate("A", J, { now: CUTOFF, db: db as unknown as LockDb, travelMatrix });
  assert.equal(summary.linesWithoutPrice, 1);
  assert.match(read("src/app/api/cron/lock-orders/route.ts"), /lock-orders-line-without-price/);
  assert.match(read("src/app/api/cron/billing/route.ts"), /billing-order-skipped/);
});

test("AUDIT-MVP I1 (RG-01) : une validation envoyée à 16h59 qui attend la fin du verrouillage est refusée", async () => {
  const { db, tables } = fixture();
  // Le verrou du jour est tenu par le verrouillage pendant 150 ms : l'heure limite passe pendant l'attente.
  (db as Row).$queryRaw = async () => {
    await sleep(150);
    return [{ locked: 1 }];
  };
  const justBefore = new Date(CUTOFF.getTime() - 50);
  const input = { deliveryDate: J, slotId: "s6", lines: [{ productId: "baguette", quantity: 3 }] };
  await assert.rejects(saveMerchantOrder(A1, input, justBefore, db as unknown as OrderDb), { status: 409, code: "DEADLINE_PASSED" });
  assert.equal(rows(tables, "order", { merchantId: "A1" }).length, 0, "aucune commande VALIDATED créée après le verrouillage");
});

test("AUDIT-MVP I1 : une annulation n'écrase jamais une commande verrouillée pendant l'attente du verrou", async () => {
  const { db, tables } = fixture();
  const input = { deliveryDate: J, slotId: "s6", lines: [{ productId: "baguette", quantity: 3 }] };
  const { order } = await saveMerchantOrder(A1, input, BEFORE, db as unknown as OrderDb);
  // Le verrouillage passe pendant que l'annulation attend le verrou du jour.
  (db as Row).$queryRaw = async () => {
    rows(tables, "order", { id: order.id })[0]!.status = "LOCKED";
    return [{ locked: 1 }];
  };
  await assert.rejects(cancelMerchantOrder(A1, order.id, BEFORE, db as unknown as OrderDb), { status: 409, code: "ORDER_LOCKED" });
  assert.equal(rows(tables, "order", { id: order.id })[0]!.status, "LOCKED");
});

test("AUDIT-MVP I3 : verrouillage en échec après l'heure limite → lockFailed, au lieu d'une journée vide sans signal", async () => {
  const { db } = fixture();
  const failing = { ...(db as Row), $transaction: async () => { throw new Error("base indisponible"); } };
  const before = await ensureDateLocked("A", J, { now: BEFORE, db: failing as unknown as LockDb, travelMatrix });
  assert.equal(before.lockFailed, false, "avant l'heure limite : rien à verrouiller");
  const after = await ensureDateLocked("A", J, { now: CUTOFF, db: failing as unknown as LockDb, travelMatrix });
  assert.equal(after.closed, true);
  assert.equal(after.lockFailed, true);
  for (const screen of ["src/features/production/production-content.tsx", "src/features/orders/admin-orders-content.tsx", "src/features/rounds/rounds-content.tsx"]) {
    assert.match(read(screen), /<DayLockFailedAlert show=\{data\.lockFailed\} \/>/, screen);
  }
});

test("AUDIT-MVP I2 (RG-01, RG-04) : modifier une commande type après 17h verrouille d'abord demain avec l'ancien modèle", async () => {
  const { db, tables } = fixture();
  const forJ = () => rows(tables, "order", { merchantId: "A2" }).filter((order) => (order.deliveryDate as Date).getTime() === day(J).getTime());
  await ensureDueDatesLocked("A", { now: BEFORE, db: db as unknown as LockDb, travelMatrix });
  assert.equal(forJ().length, 0, "avant l'heure limite de J : rien n'est généré pour J (aujourd'hui, déjà dû, est verrouillé)");
  await ensureDueDatesLocked("A", { now: CUTOFF, db: db as unknown as LockDb, travelMatrix });
  const generated = forJ();
  assert.equal(generated.length, 1, "la commande de demain part du modèle tel qu'il était à 17h");
  assert.equal(generated[0]!.status, "LOCKED");
  const failing = { ...(db as Row), auditLog: { findFirst: async () => null }, $transaction: async () => { throw new Error("base indisponible"); } };
  await assert.rejects(ensureDueDatesLocked("A", { now: CUTOFF, db: failing as unknown as LockDb, travelMatrix }), { status: 409, code: "LOCK_FAILED" });
  for (const route of ["src/app/api/portal/recurring/route.ts", "src/app/api/portal/recurring/[id]/route.ts"]) {
    assert.match(read(route), /await ensureDueDatesLocked\(guard\.actor\.companyId\);/, route);
  }
});

test("AUDIT-MVP S1 : une entreprise de démo n'envoie aucun e-mail, même vers une vraie adresse", async () => {
  const { sendTransactionalEmail } = await import("@/lib/email/transactional-email");
  let fetched = 0;
  const env = { EMAIL_DELIVERY_MODE: "live", RESEND_API_KEY: "re_test", MAIL_FROM: "no-reply@mail.annona.fr" };
  const fetcher = (async () => {
    fetched++;
    return new Response("{}");
  }) as unknown as typeof fetch;
  const result = await sendTransactionalEmail(
    { companyId: "demopool_03_company", to: "victime@example.com", subject: "Facture", text: "t", idempotencyKey: "audit-s1", replayWindowStart: null },
    { env, fetcher } as unknown as Parameters<typeof sendTransactionalEmail>[1]
  );
  assert.equal(result.status, "disabled");
  assert.equal(fetched, 0, "aucun appel au fournisseur d'e-mails");
  // Chaque envoi pour une entreprise transmet son identifiant.
  assert.match(read("src/domains/notification/notification-channels.ts"), /companyId: recipient\.companyId,/);
  assert.match(read("src/domains/client-portal/notify.service.ts"), /sendTransactionalEmail\(\{\n    companyId,/);
  assert.match(read("src/domains/invoice/invoice-email.service.ts"), /sendTransactionalEmail\(\{\n    companyId,/);
  assert.match(read("src/domains/invoice/invoice-reminder.service.ts"), /companyId: invoice\.companyId,\n      to:/);
  assert.match(read("src/domains/notification/native-push.service.ts"), /if \(isDemoCompanyId\(recipient\.companyId\)\) return/);
});

test("AUDIT-MVP S2 : limite de débit sur l'ouverture d'une démo et sur l'inscription", () => {
  assert.match(read("src/app/api/demo/start/route.ts"), /isOverRequestLimit\("demo-start", requestSourceFromHeaders\(request\.headers\), DEMO_START_LIMIT\)/);
  const signup = read("src/app/api/auth/signup/route.ts");
  assert.match(signup, /isOverRequestLimit\("signup-source"/);
  assert.match(signup, /isOverRequestLimit\("signup-email"/);
});

test("AUDIT-MVP I4 (RG-05) : le verrouillage fige le taux de TVA et le nom avec le prix", async () => {
  const { db, tables } = fixture();
  await lockDeliveryDate("A", J, { now: CUTOFF, db: db as unknown as LockDb, travelMatrix });
  const generated = rows(tables, "order", { merchantId: "A2" })[0]!;
  const line = rows(tables, "orderLine", { orderId: generated.id })[0]!;
  assert.deepEqual([line.unitPriceFrozenCents, line.vatRateFrozenBasisPoints, line.productNameFrozen], [110, 550, "Baguette"]);
  // Correction du taux après coup : la ligne verrouillée ne bouge pas.
  rows(tables, "product", { id: "baguette" })[0]!.vatRateBasisPoints = 1000;
  await lockDeliveryDate("A", J, { now: CUTOFF, db: db as unknown as LockDb, travelMatrix });
  assert.equal(rows(tables, "orderLine", { orderId: generated.id })[0]!.vatRateFrozenBasisPoints, 550);
  assert.match(read("src/domains/order/admin-order.service.ts"), /if \(frozen\) await freezeLineVatAndName\(tx, actor\.companyId, \[orderId\]\);/);
});
