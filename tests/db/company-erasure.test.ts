import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import type { Prisma } from "@prisma/client";
import { seedCompany } from "./company-fixture";
import { prisma } from "../../src/services/prisma/client";
import { ERASED_MODELS, KEPT_MODELS, PARTLY_ERASED_MODELS, eraseCompanyData, runCompanyErasure } from "../../src/domains/data-lifecycle/company-erasure.service";
import { companyErasure } from "../../src/domains/data-lifecycle/company-erasure";
import { setPlatformCompanyAccess } from "../../src/domains/admin/account-access.service";
import { exportCompanyData } from "../../src/domains/data-lifecycle/company-export.service";
import { loadFacturXInvoice } from "../../src/domains/invoice/facturx/facturx.service";

/**
 * STRIPE-1, CGU-1 (ENF-04) — suppression réelle sur un PostgreSQL jetable (clés étrangères comprises), lancée par la CI
 * après les migrations et à la main avec `npm run test:erasure-db`. Refuse toute base qui n'est pas locale
 * (contrôle fait avant la première requête : importer le client n'ouvre pas de connexion).
 */
const host = new URL(process.env.DATABASE_URL ?? "postgresql://absent").hostname;
if (!["127.0.0.1", "localhost"].includes(host)) throw new Error("test:erasure-db : DATABASE_URL doit viser une base locale jetable.");


const NOW = new Date("2027-03-29T06:40:00.000Z");
const MODELS = [...ERASED_MODELS, ...KEPT_MODELS, ...PARTLY_ERASED_MODELS];

type Counter = { count(args: { where: { companyId: string } }): Promise<number> };
async function counts(companyId: string) {
  const result: Record<string, number> = {};
  for (const model of MODELS) result[model] = await (prisma as unknown as Record<string, Counter>)[model]!.count({ where: { companyId } });
  return result;
}

const A = "test-erasure-a";
const B = "test-erasure-b";
const invoices: Record<string, string> = {};
const externals = () => {
  const calls = { files: [] as string[], accounts: [] as string[] };
  return { calls, deleteFiles: async (id: string) => void calls.files.push(id), deleteAccount: async (id: string) => void calls.accounts.push(id) };
};

before(async () => {
  invoices.A = (await seedCompany(A)).invoiceId;
  // Voisine active : rien ne doit y bouger.
  invoices.B = (await seedCompany(B, { subscriptionStatus: "active", endedAt: null })).invoiceId;
});
after(() => prisma.$disconnect());

test("la préparation remplit chaque table qui porte une entreprise", async () => {
  for (const [model, count] of Object.entries(await counts(A))) assert.ok(count > 0, `${model} vide : à ajouter à la préparation`);
});

test("la copie du gérant contient tout, sans code de boutique ni identifiant Stripe", async () => {
  const copy = await exportCompanyData(A);
  assert.ok(copy);
  for (const [name, rows] of Object.entries(copy.data)) assert.ok(Array.isArray(rows) ? rows.length > 0 : rows, `${name} vide`);
  const text = JSON.stringify(copy);
  for (const secret of ["SECRET_CODE_HASH", "cus_test", "sub_test", "evt_1", `auth-${A}`, B]) assert.equal(text.includes(secret), false, secret);
  assert.equal(copy.counts.productSizes, 1);
  assert.equal(copy.data.cakeOrders[0]!.customerName, "Camille");
});

test("rien n'est supprimé avant l'heure, sans avis reçu, ou si l'abonnement existe encore chez Stripe", async () => {
  const before = await counts(A);
  assert.equal(await eraseCompanyData(A, new Date("2027-03-28T20:00:00.000Z"), prisma), null, "dernier jour gardé");
  const jobKey = `stripe1-erasure:${A}:2026-12-28:7:${A}-boss`;
  await prisma.operationJob.update({ where: { jobKey }, data: { lastError: "SKIPPED:EMAIL_DISABLED" } });
  assert.equal(await eraseCompanyData(A, NOW, prisma), null, "avis jamais parti");
  await prisma.operationJob.update({ where: { jobKey }, data: { lastError: null } });
  const { settings } = await prisma.company.findUniqueOrThrow({ where: { id: A } });
  const unpaid = structuredClone(settings) as { plan: { billing: { subscriptionStatus: string } } };
  unpaid.plan.billing.subscriptionStatus = "unpaid";
  await prisma.company.update({ where: { id: A }, data: { settings: unpaid } });
  assert.equal(await eraseCompanyData(A, NOW, prisma), null, "impayé, abonnement encore ouvert");
  await prisma.company.update({ where: { id: A }, data: { settings: settings as Prisma.InputJsonValue } });
  const closed = externals();
  assert.equal((await runCompanyErasure({ now: NOW, db: prisma, externals: closed, enabled: false })).run.due, 1);
  assert.deepEqual(closed.calls, { files: [], accounts: [] }, "coupé : rien ne part");
  assert.deepEqual(await counts(A), before);
});

test("une panne au milieu annule tout", async () => {
  const before = await counts(A);
  await prisma.$executeRawUnsafe(`CREATE FUNCTION test_erasure_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER test_erasure_fail BEFORE DELETE ON "delivery_zones" FOR EACH ROW EXECUTE FUNCTION test_erasure_fail()`);
  const idle = externals();
  try {
    assert.equal((await runCompanyErasure({ now: NOW, db: prisma, externals: idle, enabled: true })).run.failed, 1);
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER test_erasure_fail ON "delivery_zones"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION test_erasure_fail()`);
  }
  assert.deepEqual(await counts(A), before);
  assert.deepEqual(idle.calls, { files: [], accounts: [] }, "ni photo ni compte retiré si la base n'a rien supprimé");
});

test("à terme : tout part sauf les factures, dont le contenu reste identique ; la voisine n'est pas touchée", async () => {
  const [neighbour, invoice] = [await counts(B), await loadFacturXInvoice({ invoiceId: invoices.A!, companyId: A })];
  assert.deepEqual(invoice!.pdf.orders!.map((order) => [order.reference, order.amount, order.shortage]), [["C-1", 10.4, false], ["C-2", 8.2, true]]);

  const failing = { ...externals(), deleteFiles: async () => { throw new Error("stockage indisponible"); } };
  const first = await runCompanyErasure({ now: NOW, db: prisma, externals: failing, enabled: true });
  assert.deepEqual([first.run.erased, first.run.failed, first.run.leftovers], [1, 0, 1]);
  assert.deepEqual(failing.calls.accounts.sort(), [`auth-${A}-boss`, `auth-${A}-driver`]);

  const left = await counts(A);
  for (const model of ERASED_MODELS) assert.equal(left[model], model === "auditLog" ? 2 : 0, model);
  assert.deepEqual([left.user, left.merchant, left.invoice, left.invoiceLine, left.payment, left.invoiceCounter], [0, 1, 1, 2, 1, 1]);
  assert.deepEqual(await loadFacturXInvoice({ invoiceId: invoices.A!, companyId: A }), invoice, "même facture avant et après");

  const company = await prisma.company.findUniqueOrThrow({ where: { id: A } });
  assert.deepEqual([company.status, company.phone, company.depotLatitude], ["INACTIVE", null, null]);
  assert.deepEqual(Object.keys(company.settings as object).sort(), ["billing", "dataErasure", "einvoicing", "plan", "termsAccepted"]);
  const [client] = await prisma.merchant.findMany({ where: { companyId: A } });
  assert.deepEqual([client!.contactName, client!.contactPhone, client!.contactEmail, client!.accessInstructions, client!.latitude, client!.zoneId], [null, null, null, null, null, null]);
  assert.equal(client!.billingEmail, "facture@client.test");

  // Le lendemain : seules les photos restaient, puis plus rien à faire.
  const next = externals();
  assert.equal((await runCompanyErasure({ now: NOW, db: prisma, externals: next, enabled: false })).run.leftovers, 0);
  assert.deepEqual(next.calls, { files: [A], accounts: [] });
  assert.deepEqual(companyErasure((await prisma.company.findUniqueOrThrow({ where: { id: A } })).settings), { erasedAt: NOW.toISOString(), authIds: [], filesPending: false });
  const done = externals();
  await runCompanyErasure({ now: NOW, db: prisma, externals: done, enabled: true });
  assert.deepEqual(done.calls, { files: [], accounts: [] });

  assert.deepEqual(await counts(B), neighbour);
  assert.ok((await loadFacturXInvoice({ invoiceId: invoices.B!, companyId: B }))!.pdf.orders!.length === 2);
});

test("CGU-1 : essai sans offre, trois mois après, avec ses deux avis ; ni avant, ni si un paiement a commencé", async () => {
  const C = "test-erasure-trial";
  const neighbour = await counts(B);
  const { invoiceId } = await seedCompany(C, {}, { endedOn: "2026-12-30", completedAt: new Date("2027-03-24T06:41:00.000Z") });
  const { plan, ...settings } = (await prisma.company.findUniqueOrThrow({ where: { id: C } })).settings as Record<string, Prisma.InputJsonValue>;
  assert.ok(plan);
  await prisma.company.update({ where: { id: C }, data: { status: "TRIAL", createdAt: new Date("2026-12-01T09:00:00.000Z"), settings } });
  const invoice = await loadFacturXInvoice({ invoiceId, companyId: C });
  const before = await counts(C);
  const due = new Date("2027-03-31T06:40:00.000Z");

  assert.equal(await eraseCompanyData(C, due, prisma), null, "premier avis jamais parti");
  await prisma.operationJob.create({
    data: { companyId: C, jobKey: `stripe1-erasure:${C}:2026-12-30:30:${C}-boss`, type: "CLIENT_NOTIFICATION", status: "SUCCEEDED", completedAt: new Date("2027-03-01T06:41:00.000Z"), payload: {} },
  });
  assert.equal(await eraseCompanyData(C, new Date("2027-03-30T20:00:00.000Z"), prisma), null, "dernier jour gardé");
  const paying = { ...settings, termsAccepted: [{ document: "cgv", version: "2026-12-29", acceptedAt: "2027-03-30T20:00:00.000Z", userId: `${C}-boss` }] };
  await prisma.company.update({ where: { id: C }, data: { settings: paying } });
  assert.equal(await eraseCompanyData(C, due, prisma), null, "prélèvement peut-être en cours");
  await prisma.company.update({ where: { id: C }, data: { settings } });
  // Vrai geste de l'équipe : couper puis rétablir laisse la trace qui périme les avis antérieurs, essai rétabli.
  assert.equal((await setPlatformCompanyAccess(C, "suspend")).ok, true);
  assert.deepEqual(await setPlatformCompanyAccess(C, "restore"), { ok: true, status: "TRIAL" });
  const trace = await prisma.auditLog.findFirstOrThrow({ where: { companyId: C, entityType: "Access" } });
  await prisma.auditLog.update({ where: { id: trace.id }, data: { createdAt: new Date("2027-03-25T09:00:00.000Z") } });
  assert.equal(await eraseCompanyData(C, due, prisma), null, "accès rétabli après l'avis");
  await prisma.auditLog.update({ where: { id: trace.id }, data: { createdAt: new Date("2027-03-20T09:00:00.000Z") } });
  assert.deepEqual(await counts(C), { ...before, operationJob: before.operationJob! + 1, auditLog: before.auditLog! + 1 });

  const done = externals();
  assert.equal((await runCompanyErasure({ now: due, db: prisma, externals: done, enabled: true })).run.erased, 1);
  assert.deepEqual([done.calls.files, done.calls.accounts.sort()], [[C], [`auth-${C}-boss`, `auth-${C}-driver`]]);
  const left = await counts(C);
  // Messages de support, tournées (photos), journal et commandes sur mesure des particuliers compris.
  for (const model of ERASED_MODELS) assert.equal(left[model], model === "auditLog" ? 2 : 0, model);
  assert.deepEqual([left.user, left.invoice], [0, 1]);
  assert.deepEqual(await loadFacturXInvoice({ invoiceId, companyId: C }), invoice);
  assert.equal((await prisma.company.findUniqueOrThrow({ where: { id: C } })).status, "INACTIVE");
  assert.deepEqual(await counts(B), neighbour);
});
