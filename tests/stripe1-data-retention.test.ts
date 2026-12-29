import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Prisma, type PrismaClient } from "@prisma/client";
import { dataKeptUntil } from "../src/domains/company/read-only";
import { announcedLastDay, companyErasureEnabled, erasureNoticeFor, erasureSchedule } from "../src/domains/data-lifecycle/company-erasure";
import { deliverErasureNoticeJob, erasureNoticeServed, queueErasureNotice, type ErasureNoticeDb } from "../src/domains/data-lifecycle/company-erasure-notice.service";
import { ERASED_MODELS, KEPT_MODELS, PARTLY_ERASED_MODELS, runCompanyErasure } from "../src/domains/data-lifecycle/company-erasure.service";
import { allOptions } from "../src/domains/company/plan";
import type { TransactionalEmailInput } from "../src/lib/email/transactional-email";
import { createMemoryDb } from "./helpers/memory-db";

// STRIPE-1 (ENF-04) : copie des données, avis puis suppression 3 mois après la fin d'un abonnement.
// La suppression elle-même (clés étrangères comprises) est testée sur PostgreSQL : tests/db/company-erasure.test.ts.

type Row = Record<string, unknown>;
const at = (iso: string) => new Date(iso);
const ENDED_AT = "2026-12-28T10:00:00.000Z";

function company(billing: Row = {}, more: Row = {}) {
  return {
    id: "A", name: "Fournil A", status: "ACTIVE", createdAt: at("2026-06-01T08:00:00Z"), updatedAt: at("2026-12-28T10:00:00Z"), timezone: "Europe/Paris",
    settings: { plan: { tier: "start", options: allOptions(false), billing: { source: "stripe", mode: "live", subscriptionStatus: "canceled", endedAt: ENDED_AT, ...billing } } },
    ...more,
  };
}

test("STRIPE-1 ENF-04 : données gardées trois mois jour pour jour, fin de mois comprise", () => {
  const ended = (since: string) => dataKeptUntil({ reason: "SUBSCRIPTION_ENDED", since });
  assert.equal(ended("2026-12-28"), "2027-03-28");
  assert.equal(ended("2026-11-30"), "2027-02-28");
  assert.equal(ended("2027-11-30"), "2028-02-29", "année bissextile");
  assert.equal(ended("2026-10-31"), "2027-01-31");
  assert.equal(dataKeptUntil({ reason: "TRIAL_ENDED", since: "2026-12-30" }), "2027-03-30", "essai sans offre : même durée (29 décembre 2026)");
  assert.equal(dataKeptUntil({ reason: "TRIAL_ENDED", since: "2026-11-30" }), "2027-02-28");
  assert.equal(dataKeptUntil(null), null);
});

test("STRIPE-1 ENF-04 : calendrier de suppression et avis à 30 puis 7 jours", () => {
  const left = (iso: string, subject: Row = company()) => erasureSchedule(subject, at(iso))?.daysLeft;
  assert.equal(left("2027-03-28T20:00:00Z"), 1, "dernier jour gardé");
  assert.equal(left("2027-03-28T22:30:00Z"), 0, "le lendemain à Paris");
  assert.equal(left("2027-03-22T06:40:00Z"), 7);
  for (const subject of [company({ endedAt: null }), company({ source: "manual" }), company({ source: "manual" }, { status: "TRIAL" }), company({}, { status: "SUSPENDED", settings: {} })]) {
    assert.equal(erasureSchedule(subject, at("2028-01-01T00:00:00Z")), null);
  }
  assert.deepEqual([31, 30, 8, 7, 1, 0].map(erasureNoticeFor), [null, 30, 30, 7, 7, 7]);
  const announced = (iso: string) => announcedLastDay(erasureSchedule(company(), at(iso))!, at(iso));
  assert.equal(announced("2027-02-27T06:40:00Z"), "2027-03-28");
  assert.equal(announced("2027-03-22T06:40:00Z"), "2027-03-28");
  assert.equal(announced("2027-05-10T06:40:00Z"), "2027-05-16", "avis en retard : 7 jours pleins annoncés");
});

test("STRIPE-1 ENF-04 : la suppression est coupée tant qu'elle n'est pas activée exprès", async () => {
  for (const value of [undefined, "", "true", "1", "ON"]) assert.equal(companyErasureEnabled({ COMPANY_DATA_ERASURE: value }), false, String(value));
  assert.equal(companyErasureEnabled({ COMPANY_DATA_ERASURE: "on" }), true);
  assert.match(readFileSync(".env.example", "utf8"), /^COMPANY_DATA_ERASURE=$/m);
  // Seule la lecture des entreprises est permise : toute autre table ferait échouer le test.
  const db = { company: { findMany: async () => [company()] } } as unknown as PrismaClient;
  const externals = { deleteFiles: async () => assert.fail("photos"), deleteAccount: async () => assert.fail("compte") };
  const { run, jobIds } = await runCompanyErasure({ now: at("2027-04-10T06:40:00Z"), db, externals, enabled: false });
  assert.deepEqual([run, jobIds], [{ enabled: false, notices: 0, due: 1, erased: 0, blocked: {}, failed: 0, leftovers: 0 }, []]);
});

test("STRIPE-1 ENF-04 : chaque table qui porte une entreprise est supprimée ou gardée exprès", () => {
  const covered = [...ERASED_MODELS, ...KEPT_MODELS, ...PARTLY_ERASED_MODELS].map((name) => name[0]!.toUpperCase() + name.slice(1));
  const expected = Prisma.dmmf.datamodel.models.filter((model) => model.fields.some((field) => field.name === "companyId")).map((model) => model.name);
  // Place de démo : son entreprise n'est jamais un abonné.
  assert.deepEqual([...covered, "DemoPoolEnvironment"].sort(), [...expected].sort());
});

function noticeFixture(subject: Row = company()) {
  const tables: Record<string, Row[]> = {
    company: [subject],
    role: [{ id: "r-admin", systemRole: "ADMIN" }, { id: "r-baker", systemRole: "BAKER" }],
    user: [
      { id: "boss", companyId: "A", roleId: "r-admin", status: "ACTIVE", email: "boss@exemple.test", firstName: "Camille", settings: {} },
      { id: "mini", companyId: "A", roleId: "r-admin", status: "ACTIVE", email: "mini@exemple.test", firstName: "Mini", settings: { miniAdmin: { modules: ["settings"] } } },
      { id: "baker", companyId: "A", roleId: "r-baker", status: "ACTIVE", email: "baker@exemple.test", firstName: "Fournil", settings: {} },
    ],
    operationJob: [],
  };
  const db = createMemoryDb(tables, { decorate: { operationJob: (row) => ({ status: row.status ?? "PENDING", attempts: 0 }) } });
  return { tables, db: db as unknown as ErasureNoticeDb };
}

test("STRIPE-1 ENF-04 : un seul avis par échéance ; sans avis reçu depuis 7 jours, pas de suppression", async () => {
  const { tables, db } = noticeFixture();
  const queue = (iso: string) => queueErasureNotice(db, { id: "A", timezone: "Europe/Paris" }, erasureSchedule(company(), at(iso))!);
  const served = (iso: string) => erasureNoticeServed(db, company(), erasureSchedule(company(), at(iso))!);
  assert.equal((await queue("2027-02-20T06:40:00Z")).length, 0, "trop tôt");
  for (const iso of ["2027-02-27T06:40:00Z", "2027-02-28T06:40:00Z", "2027-03-22T06:40:00Z", "2027-03-23T06:40:00Z"]) await queue(iso);
  assert.deepEqual(tables.operationJob!.map((job) => job.jobKey), ["stripe1-erasure:A:2026-12-28:30:boss", "stripe1-erasure:A:2026-12-28:7:boss"]);
  assert.equal(await served("2027-03-29T06:40:00Z"), false, "avis encore en file");

  const last = tables.operationJob![1]!;
  Object.assign(last, { status: "SUCCEEDED", completedAt: at("2027-03-22T06:41:00Z"), lastError: "SKIPPED:EMAIL_DISABLED" });
  assert.equal(await served("2027-03-29T06:40:00Z"), false, "e-mail jamais parti");
  assert.equal((await queue("2027-03-29T06:40:00Z")).length, 1, "l'avis non envoyé repart");
  assert.deepEqual([last.status, last.lastError, last.completedAt], ["PENDING", null, null]);

  Object.assign(last, { status: "SUCCEEDED", completedAt: at("2027-03-29T06:41:00Z"), lastError: null });
  assert.equal(await served("2027-04-04T06:40:00Z"), false, "6 jours");
  assert.equal(await served("2027-04-05T06:40:00Z"), true, "7 jours");
  assert.equal((await queue("2027-04-05T06:40:00Z")).length, 0, "avis reçu : jamais renvoyé");

  // Suppression restée bloquée longtemps (entreprise suspendue…) : l'ancien avis ne vaut plus, un autre part, une fois.
  assert.equal(await served("2027-06-01T06:40:00Z"), false, "avis de deux mois");
  assert.equal((await queue("2027-06-01T06:40:00Z")).length, 1);
  assert.equal(tables.operationJob!.at(-1)!.jobKey, "stripe1-erasure:A:2026-12-28:7:boss:2027-06-01");
  Object.assign(tables.operationJob!.at(-1)!, { status: "SUCCEEDED", completedAt: at("2027-06-01T06:41:00Z") });
  assert.equal((await queue("2027-06-02T06:40:00Z")).length, 0);
  assert.equal(tables.operationJob!.length, 3, "un seul renouvellement");
  assert.deepEqual([await served("2027-06-07T06:40:00Z"), await served("2027-06-08T06:40:00Z")], [false, true]);
});

test("STRIPE-1 ENF-04 : contenu de l'avis, et abandon si l'abonnement a repris", async () => {
  const { tables, db } = noticeFixture();
  const sent: TransactionalEmailInput[] = [];
  const send = async (input: TransactionalEmailInput) => { sent.push(input); return { status: "sent" as const, mode: "test" as const, recipient: input.to }; };
  const payload = { kind: "ERASURE_NOTICE", companyId: "A", userId: "boss", endedOn: "2026-12-28" };
  const deps = { db, send, now: at("2027-03-22T06:41:00Z"), appUrl: "https://app.test/", replayWindowStart: null, enabled: true };
  await deliverErasureNoticeJob(payload, "k", deps);
  assert.equal(sent[0]!.to, "boss@exemple.test");
  assert.equal(sent[0]!.subject, "Vos données Annona sont gardées jusqu'au 28 mars 2027");
  assert.match(sent[0]!.text, /Fournil A a pris fin le 28 décembre 2026/);
  assert.match(sent[0]!.text, /https:\/\/app\.test\/settings\/subscription/);

  await assert.rejects(deliverErasureNoticeJob(payload, "k", { ...deps, enabled: false }), /ERASURE_DISABLED/);
  await assert.rejects(deliverErasureNoticeJob({ ...payload, endedOn: "2026-09-01" }, "k", deps), /ERASURE_NOT_DUE/, "ancienne fin d'abonnement");
  tables.company![0] = company({ endedAt: null, subscriptionStatus: "active" });
  await assert.rejects(deliverErasureNoticeJob(payload, "k", deps), /ERASURE_NOT_DUE/);
  assert.equal(sent.length, 1);
});

test("STRIPE-1 ENF-04 : passage quotidien protégé, et copie réservée au gérant", async () => {
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> };
  assert.deepEqual(vercel.crons.filter((cron) => cron.path === "/api/cron/data-retention"), [{ path: "/api/cron/data-retention", schedule: "40 6 * * *" }]);
  const { GET } = await import("../src/app/api/cron/data-retention/route");
  const previous = process.env.CRON_SECRET;
  process.env.CRON_SECRET = "attendu";
  try {
    assert.equal((await GET(new Request("http://x/api/cron/data-retention"))).status, 401);
    assert.equal((await GET(new Request("http://x/api/cron/data-retention", { headers: { authorization: "Bearer faux" } }))).status, 401);
  } finally {
    if (previous === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previous;
  }
  const route = readFileSync("src/app/api/company/export/route.ts", "utf8");
  const order = ['requireCompanyAdmin("settings:read")', "miniAdminModules(user) !== null", "isDemoCompanyId(companyId)", "isOverRequestLimit(", "visitCompanyExport("].map((step) => route.indexOf(step));
  assert.ok(order.every((index, position) => index > (order[position - 1] ?? 0)), "contrôles avant la lecture");
});
