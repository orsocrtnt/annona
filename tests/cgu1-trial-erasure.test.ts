/**
 * CGU-1, STRIPE-1 (ENF-04) — données d'un essai terminé sans offre (décision d'Orso du 29 décembre 2026) : 3 mois, deux
 * avis en entier, et tout ce qui interdit la suppression. Le vrai passage quotidien est rejoué jour après jour ; seuls
 * l'e-mail, le stockage et les comptes Supabase sont simulés. Suppression sur PostgreSQL : tests/db/company-erasure.test.ts.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { PrismaClient } from "@prisma/client";
import { allOptions } from "../src/domains/company/plan";
import { companyErasure, erasureSchedule, withFullNotice } from "../src/domains/data-lifecycle/company-erasure";
import { deliverErasureNoticeJob, type ErasureNoticeDb } from "../src/domains/data-lifecycle/company-erasure-notice.service";
import { ERASED_MODELS, eraseCompanyData, runCompanyErasure, type ErasureRun } from "../src/domains/data-lifecycle/company-erasure.service";
import type { TransactionalEmailInput } from "../src/lib/email/transactional-email";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const at = (iso: string) => new Date(iso);
const plan = (billing: Row) => ({ plan: { tier: "start", options: allOptions(true), billing } });

/** Inscrite le 1er décembre 2026 : dernier jour d'essai le 30 décembre, données gardées jusqu'au 30 mars 2027. */
const trial = (more: Row = {}): Row => ({
  id: "A", name: "Fournil A", status: "TRIAL", createdAt: at("2026-12-01T09:00:00Z"), updatedAt: at("2026-12-01T09:00:00Z"), timezone: "Europe/Paris", settings: {}, ...more,
});

function world(company: Row = trial(), auditLog: Row[] = []) {
  const id = company.id as string;
  const tables: Record<string, Row[]> = {
    company: [company],
    role: [{ id: "r-admin", systemRole: "ADMIN" }, { id: "r-super", systemRole: "SUPER_ADMIN" }],
    user: [{ id: "boss", companyId: id, roleId: "r-admin", status: "ACTIVE", email: "boss@exemple.test", firstName: "Camille", settings: {}, authId: "auth-boss" }],
    operationJob: [],
    auditLog,
  };
  const memory = createMemoryDb(tables, { decorate: { operationJob: (row) => ({ status: row.status ?? "PENDING", attempts: 0 }) } }) as unknown as Record<string, Row>;
  // Requêtes que la base en mémoire ne sait pas lire (verrou, filtres de relation) : hors des règles testées ici.
  const empty = { deleteMany: async () => ({ count: 0 }) };
  const tx = Object.assign(Object.create(memory) as Record<string, unknown>, Object.fromEntries(ERASED_MODELS.filter((model) => !memory[model]).map((model) => [model, empty])), {
    $queryRaw: async () => [], $executeRaw: async () => 0, invoice: { findMany: async () => [] }, merchant: empty,
    user: {
      ...memory.user,
      // Seule la liste des comptes à supprimer filtre sur la relation `role` ; toute autre lecture garde ses vrais filtres.
      findMany: async (args: { where: Row }) => (args.where.role ? tables.user! : (memory.user!.findMany as (query: unknown) => Promise<Row[]>)(args)),
    },
  });
  const db = Object.assign(Object.create(memory) as Record<string, unknown>, { $transaction: async (work: (client: unknown) => unknown) => work(tx) }) as unknown as PrismaClient;
  const sent: Array<{ day: string; input: TransactionalEmailInput }> = [];
  const externals = { deleteFiles: async () => {}, deleteAccount: async () => {} };

  /** Un passage, puis l'envoi des avis mis en file, comme la vraie file de tâches. */
  async function pass(day: string, options: { email?: boolean; time?: string; fail?: boolean | string } = {}): Promise<ErasureRun> {
    const now = at(`${day}T${options.time ?? "06:40:00"}Z`);
    const { run, jobIds } = await runCompanyErasure({ now, db, externals, enabled: true });
    for (const job of tables.operationJob!.filter((row) => jobIds.includes(row.id as string))) {
      if (options.fail === true || (options.fail && options.fail === (job.payload as Row).userId)) {
        Object.assign(job, { status: "FAILED", lastError: "RESEND" });
        continue;
      }
      const send = async (input: TransactionalEmailInput) => {
        if (options.email === false) return { status: "disabled" as const, mode: "disabled" as const, reason: "disabled" };
        sent.push({ day, input });
        return { status: "sent" as const, mode: "test" as const, recipient: input.to };
      };
      const outcome = await deliverErasureNoticeJob(job.payload as never, job.jobKey as string, { db: db as unknown as ErasureNoticeDb, send, now, appUrl: "https://app.test", replayWindowStart: null, enabled: true })
        .then(() => null, (error: Error) => `SKIPPED:${error.message}`);
      Object.assign(job, { status: "SUCCEEDED", completedAt: now, lastError: outcome });
    }
    return run;
  }
  /** Un passage par jour, bornes comprises ; rend le jour de la suppression, ou `null`. */
  async function passes(from: string, to: string, options: { email?: boolean; time?: string; fail?: boolean | string } = {}): Promise<string | null> {
    for (let time = Date.parse(from); time <= Date.parse(to); time += 86_400_000) {
      const day = new Date(time).toISOString().slice(0, 10);
      const run = await pass(day, options);
      assert.equal(run.failed, 0, day);
      if (run.erased) return day;
    }
    return null;
  }
  return { tables, db, sent, pass, passes, company: () => tables.company![0]! };
}

test("CGU-1 ENF-04 : essai sans offre, avis à 30 puis 7 jours, suppression au lendemain des 3 mois", async () => {
  const { sent, passes, company } = world(trial({ email: "contact@fournil.test", siren: "123456789", settings: { einvoicing: { vatNumber: "FR1" }, termsAccepted: [] } }));
  assert.equal(await passes("2026-12-20", "2027-06-30"), "2027-03-31");
  assert.deepEqual(sent.map(({ day }) => day), ["2027-03-01", "2027-03-24"]);
  for (const { input } of sent) {
    assert.equal(input.subject, "Vos données Annona sont gardées jusqu'au 30 mars 2027");
    assert.match(input.text, /Votre essai d'Annona pour Fournil A s'est terminé le 30 décembre 2026, sans offre choisie\. Ses données sont gardées 3 mois/);
    assert.doesNotMatch(input.text, /abonnement de|abonnement a pris fin/i);
  }
  assert.equal(company().status, "INACTIVE");
  assert.ok(companyErasure(company().settings));
  // Aucune facture : l'identité légale part aussi, il reste le nom et la preuve d'acceptation.
  assert.deepEqual([company().name, company().email, company().siren], ["Fournil A", null, null]);
  assert.deepEqual(Object.keys(company().settings as Row).sort(), ["dataErasure", "termsAccepted"]);
});

test("CGU-1 ENF-04 : essai fini bien avant l'activation, délais complets et dates annoncées tenues", async () => {
  const { sent, pass, passes } = world(trial({ createdAt: at("2026-06-01T09:00:00Z") }));
  const first = await pass("2027-05-10");
  assert.deepEqual([first.due, first.erased, first.notices, first.blocked], [1, 0, 1, { NOTICE_MISSING: 1 }]);
  assert.deepEqual((await pass("2027-05-11")).blocked, {}, "prévenu : rien d'anormal");
  assert.equal(await passes("2027-05-12", "2027-08-01"), "2027-06-09");
  assert.deepEqual(sent.map(({ day, input }) => [day, input.subject.split("jusqu'au ")[1]]), [["2027-05-10", "8 juin 2027"], ["2027-06-02", "8 juin 2027"]]);
});

test("CGU-1 ENF-04 : avis jamais parti, ou plus de gérant : aucune suppression, et c'est signalé", async () => {
  const silent = world();
  assert.equal(await silent.passes("2027-02-20", "2027-09-30", { email: false }), null);
  assert.deepEqual((await silent.pass("2027-10-01", { email: false })).blocked, { NOTICE_MISSING: 1 });
  assert.equal(await silent.passes("2027-10-02", "2027-12-31"), "2027-11-01", "e-mails rétablis : 30 jours pleins depuis le premier vrai envoi");
  const alone = world();
  alone.tables.user![0]!.status = "INACTIVE";
  assert.equal(await alone.passes("2027-02-20", "2027-05-30"), null);
  assert.deepEqual((await alone.pass("2027-06-01")).blocked, { NOTICE_MISSING: 1 });
});

test("CGU-1 ENF-04 : ce qui interdit toute annonce et toute suppression d'un essai", async () => {
  const cases: Array<[label: string, blocker: string | null, company: Row, audit?: Row[]]> = [
    ["démo publique", null, trial({ id: "demopool_01_company" })],
    ["ancienne démo ou seed", null, trial({ settings: { demo: true } })],
    ["offre réglée par l'équipe", null, trial({ settings: plan({ source: "manual" }) })],
    ["abonnement payé", null, trial({ status: "ACTIVE", settings: plan({ source: "stripe", mode: "live", stripeSubscriptionId: "sub", subscriptionStatus: "active" }) })],
    ["suspendue", null, trial({ status: "SUSPENDED" })],
    ["désactivée", null, trial({ status: "INACTIVE" })],
    ...["incomplete", "incomplete_expired", "past_due", "unpaid", "active", "paused", "statut_inconnu"].map((subscriptionStatus): [string, string, Row] => [
      `abonnement ${subscriptionStatus}`, "SUBSCRIPTION_OPEN", trial({ settings: plan({ source: "stripe", mode: "live", stripeSubscriptionId: "sub", subscriptionStatus }) }),
    ]),
    ["abonnement sans statut", "SUBSCRIPTION_OPEN", trial({ settings: plan({ source: "stripe", mode: "live", stripeSubscriptionId: "sub" }) })],
    // STRIPE-1 : compte Stripe de test, ou offre d'avant le passage en réel (mode absent).
    ["abonnement de test résilié", "SUBSCRIPTION_TEST", trial({ settings: plan({ source: "stripe", mode: "test", stripeSubscriptionId: "sub", subscriptionStatus: "canceled" }) })],
    ["abonnement de test terminé", "SUBSCRIPTION_TEST", trial({ status: "ACTIVE", settings: plan({ source: "stripe", stripeSubscriptionId: "sub", subscriptionStatus: "canceled", endedAt: "2026-12-30T10:00:00.000Z" }) })],
    ["offre illisible", "PLAN_UNREADABLE", trial({ settings: { plan: { tier: "ancien", billing: { source: "manual" } } } })],
    ["paiement commencé (client Stripe créé)", "PAYMENT_PENDING", trial({ settings: plan({ source: "default", stripeCustomerId: "cus", updatedAt: "2027-04-20T10:00:00.000Z" }) })],
    ["CGV acceptées avant de payer", "PAYMENT_PENDING", trial({ settings: { termsAccepted: [{ document: "cgv", version: "2026-12-29", acceptedAt: "2027-04-20T10:00:00.000Z", userId: "boss" }] } })],
    ["date de paiement illisible", "PAYMENT_PENDING", trial({ settings: plan({ source: "default", updatedAt: "hier" }) })],
    [
      "offre de l'équipe recouverte par un paiement terminé", "TEAM_OFFER", trial({ settings: plan({ source: "stripe", mode: "live", subscriptionStatus: "canceled" }) }),
      [{ id: "log", companyId: "A", actorId: null, entityType: "CompanyPlan", after: { source: "manual" } }],
    ],
    [
      "offre de l'équipe posée sur un paiement terminé", "TEAM_OFFER", trial({ settings: plan({ source: "stripe", mode: "live", subscriptionStatus: "canceled" }) }),
      [{ id: "log", companyId: "A", actorId: "team", entityType: "CompanyPlan", after: { source: "stripe" } }],
    ],
  ];
  for (const [label, blocker, company, audit] of cases) {
    const { tables, db, sent, pass } = world(company, audit);
    const id = company.id as string;
    // Les deux avis sont pourtant partis dans les délais : seul le blocage retient la suppression.
    for (const [notice, day] of [[30, "2027-04-01"], [7, "2027-04-24"]] as const) {
      tables.operationJob!.push({ id: `n${notice}`, companyId: id, jobKey: `stripe1-erasure:${id}:2026-12-30:${notice}:boss`, status: "SUCCEEDED", completedAt: at(`${day}T06:41:00Z`), lastError: null });
    }
    const run = await pass("2027-05-05");
    assert.deepEqual([run.erased, run.failed, run.notices, run.blocked], [0, 0, 0, blocker ? { [blocker]: 1 } : {}], label);
    assert.equal(await eraseCompanyData(id, at("2027-05-05T06:40:00Z"), db), null, `${label} : revérifié dans la transaction`);
    assert.equal(tables.user!.length, 1, label);
    assert.equal(sent.length, 0, label);
  }
  // Témoin : la même entreprise sans blocage est bien supprimée ce jour-là.
  const free = world();
  for (const [notice, day] of [[30, "2027-04-01"], [7, "2027-04-24"]] as const) {
    free.tables.operationJob!.push({ id: `n${notice}`, companyId: "A", jobKey: `stripe1-erasure:A:2026-12-30:${notice}:boss`, status: "SUCCEEDED", completedAt: at(`${day}T06:41:00Z`), lastError: null });
  }
  assert.equal((await free.pass("2027-05-05")).erased, 1);
});

test("CGU-1 ENF-04 : compte de l'équipe Annona dans l'entreprise, jamais supprimée", async () => {
  const { tables, passes, pass } = world();
  tables.user!.push({ id: "team", companyId: "A", roleId: "r-super", status: "ACTIVE", email: "team@exemple.test", firstName: "Équipe", settings: {} });
  assert.equal(await passes("2027-02-20", "2027-06-30"), null);
  assert.deepEqual((await pass("2027-07-01")).blocked, { TEAM_ACCOUNT: 1 });
});

test("CGU-1 ENF-04 : offre prise ou paiement commencé après l'avis, rien ne part ; l'e-mail en file non plus", async () => {
  const paid = world();
  await paid.passes("2027-02-20", "2027-03-10");
  assert.equal(paid.sent.length, 1);
  Object.assign(paid.company(), { status: "ACTIVE", settings: plan({ source: "stripe", mode: "live", stripeSubscriptionId: "sub", subscriptionStatus: "active" }) });
  assert.equal(await paid.passes("2027-03-11", "2027-08-01"), null);
  assert.equal(paid.sent.length, 1);

  const late = world();
  await late.passes("2027-02-20", "2027-03-30");
  assert.equal(late.sent.length, 2);
  // Prélèvement SEPA commencé le dernier soir : 30 jours sans suppression, puis un nouvel avis et 7 jours.
  late.company().settings = plan({ source: "default", stripeCustomerId: "cus", updatedAt: "2027-03-30T20:00:00.000Z" });
  const job = late.tables.operationJob!.at(-1)!;
  await assert.rejects(
    deliverErasureNoticeJob(job.payload as never, "k", { db: late.db as unknown as ErasureNoticeDb, now: at("2027-03-31T06:41:00Z"), replayWindowStart: null, enabled: true, send: async () => assert.fail("envoi") }),
    /ERASURE_BLOCKED/
  );
  assert.equal(await late.passes("2027-03-31", "2027-08-01"), "2027-05-07");
  assert.deepEqual(late.sent.map(({ day }) => day), ["2027-03-01", "2027-03-24", "2027-04-30"]);
});

test("CGU-1 ENF-04 : essai suspendu puis rétabli longtemps après, un nouvel avis et 7 jours avant toute suppression", async () => {
  const { sent, passes, company } = world();
  await passes("2027-02-20", "2027-03-29");
  company().status = "SUSPENDED";
  assert.equal(await passes("2027-03-30", "2027-09-30"), null);
  company().status = "TRIAL";
  assert.equal(await passes("2027-10-01", "2027-12-01"), "2027-10-08");
  assert.equal(sent.at(-1)!.day, "2027-10-01");
  assert.match(sent.at(-1)!.input.subject, /7 octobre 2027/);
});

test("CGU-1 ENF-04 : fuseau du fournisseur et fin de mois", async () => {
  // 30 mars 23 h à Paris, encore le dernier jour ; à Nouméa, le 31 est déjà commencé.
  const left = (timezone: string, iso: string) => erasureSchedule(trial({ timezone }) as never, at(iso))!.daysLeft;
  assert.equal(left("Europe/Paris", "2027-03-30T21:00:00Z"), 1);
  assert.equal(left("Pacific/Noumea", "2027-03-30T21:00:00Z"), 0);
  assert.equal(left("America/Martinique", "2027-03-31T03:00:00Z"), 1);
  // Dernier jour d'essai le 30 novembre : gardées jusqu'au 28 février.
  const monthEnd = world(trial({ createdAt: at("2026-11-01T09:00:00Z") }));
  assert.equal(await monthEnd.passes("2027-01-01", "2027-06-01"), "2027-03-01");
  // Martinique, passage à 2 h UTC : la date locale est encore celle de la veille, à chaque étape.
  const west = world(trial({ timezone: "America/Martinique" }));
  assert.equal(await west.passes("2027-02-01", "2027-06-01", { time: "02:00:00" }), "2027-04-01");
});

test("CGU-1 ENF-04 : le délai complet ne vaut que pour l'essai et ne raccourcit jamais rien", () => {
  const schedule = { reason: "TRIAL_ENDED" as const, today: "2027-02-01", endedOn: "2026-12-30", keptUntil: "2027-03-30", daysLeft: 58 };
  assert.deepEqual(withFullNotice(schedule, null), schedule);
  assert.deepEqual(withFullNotice(schedule, "2027-01-01"), schedule);
  assert.equal(withFullNotice({ ...schedule, today: "2027-04-10", daysLeft: 0 }, null).daysLeft, 30);
  const ended = { ...schedule, reason: "SUBSCRIPTION_ENDED" as const, today: "2027-04-10", daysLeft: 0 };
  assert.deepEqual(withFullNotice(ended, null), ended);
});

/** Abonnement terminé le 28 décembre 2026. */
const ended = (billing: Row = {}, more: Row = {}) =>
  trial({ status: "ACTIVE", settings: plan({ source: "stripe", mode: "live", stripeSubscriptionId: "sub", subscriptionStatus: "canceled", endedAt: "2026-12-28T10:00:00.000Z", ...billing }), ...more });

test("CGU-1 ENF-04 : accès coupé puis rétabli entre l'avis et l'échéance, sept jours pleins recommencent", async () => {
  // L'entreprise, puis le compte du gérant ; essai et abonnement terminé.
  for (const [subject, entityId] of [[trial(), "A"], [trial(), "boss"], [ended(), "A"]] as const) {
    const { tables, sent, passes } = world(subject);
    await passes("2027-02-20", "2027-03-26");
    assert.equal(sent.length, 2);
    tables.auditLog!.push({ id: "restore", companyId: "A", entityType: "Access", entityId, action: "RESTORED", createdAt: at("2027-04-14T18:00:00Z") });
    assert.equal(await passes("2027-04-15", "2027-06-01"), "2027-04-22", entityId);
    assert.deepEqual([sent.length, sent.at(-1)!.day], [3, "2027-04-15"]);
    assert.match(sent.at(-1)!.input.subject, /21 avril 2027/);
  }
});

test("CGU-1 ENF-04 : abonnement terminé puis entreprise suspendue, ni avis ni suppression", async () => {
  const { sent, pass, passes } = world(ended({}, { status: "SUSPENDED" }));
  assert.equal(await passes("2027-02-20", "2027-05-01"), null);
  assert.equal(sent.length, 0);
  assert.deepEqual((await pass("2027-05-02")).blocked, { ACCESS_CLOSED: 1 });
});

test("STRIPE-1 ENF-04 : impayé, abonnement encore ouvert, deux avis et jamais plus", async () => {
  const { sent, pass, passes } = world(ended({ subscriptionStatus: "unpaid" }));
  assert.equal(await passes("2027-02-20", "2027-12-31"), null);
  assert.equal(sent.length, 2);
  assert.deepEqual((await pass("2028-01-01")).blocked, { SUBSCRIPTION_OPEN: 1 });
});

test("CGU-1 ENF-04 : envoi en échec, un nouvel essai chaque jour ; e-mails coupés, aucune tâche en double", async () => {
  const failing = world();
  for (const day of ["2027-03-01", "2027-03-02", "2027-03-03"]) await failing.pass(day, { fail: true });
  assert.equal(await failing.passes("2027-03-04", "2027-06-01"), "2027-04-03", "30 jours pleins depuis le premier envoi réussi");
  assert.deepEqual(failing.sent.map(({ day }) => day), ["2027-03-04", "2027-03-27"]);
  const off = world();
  await off.passes("2027-02-20", "2027-05-01", { email: false });
  assert.equal(off.tables.operationJob!.length, 1);
});

test("CGU-1 ENF-04 : gérant nommé juste avant l'échéance, la date qu'on lui annonce est tenue", async () => {
  const { tables, sent, passes } = world();
  await passes("2027-02-20", "2027-03-28");
  tables.user!.push({ id: "boss2", companyId: "A", roleId: "r-admin", status: "ACTIVE", email: "deux@exemple.test", firstName: "Lou", settings: {}, authId: "auth-2" });
  assert.equal(await passes("2027-03-29", "2027-06-01"), "2027-04-05");
  assert.deepEqual([sent.at(-1)!.input.to, sent.length], ["deux@exemple.test", 3]);
  assert.match(sent.at(-1)!.input.subject, /4 avril 2027/);
});

test("CGU-1 ENF-04 : avis en file refusé pour une démo ; verrou pris avant de relire l'entreprise", async () => {
  const { db } = world(trial({ settings: { demo: true } }));
  const payload = { kind: "ERASURE_NOTICE", companyId: "A", userId: "boss", endedOn: "2026-12-30" };
  await assert.rejects(
    deliverErasureNoticeJob(payload, "k", { db: db as unknown as ErasureNoticeDb, now: at("2027-03-31T06:41:00Z"), replayWindowStart: null, enabled: true, send: async () => assert.fail("envoi") }),
    /ERASURE_NOT_DUE/
  );
  const source = readFileSync("src/domains/data-lifecycle/company-erasure.service.ts", "utf8");
  const [lock, reread] = [source.indexOf("FOR UPDATE`"), source.indexOf("await tx.company.findUnique")];
  assert.ok(lock > 0 && lock < reread);
});

test("CGU-1 ENF-04 : un gérant injoignable, rien n'est supprimé et l'autre ne reçoit pas une fausse date chaque mois", async () => {
  const { tables, sent, pass, passes } = world();
  tables.user!.push({ id: "perdu", companyId: "A", roleId: "r-admin", status: "ACTIVE", email: "perdu@exemple.test", firstName: "Lou", settings: {}, authId: "auth-2" });
  assert.equal(await passes("2027-02-20", "2027-08-31", { fail: "perdu" }), null);
  assert.equal(sent.length, 2);
  assert.deepEqual((await pass("2027-09-01", { fail: "perdu" })).blocked, { NOTICE_MISSING: 1 });
  // L'équipe coupe ce compte : l'autre gérant est prévenu de nouveau, avec sept jours pleins.
  tables.user!.at(-1)!.status = "SUSPENDED";
  assert.equal(await passes("2027-09-02", "2027-12-01"), "2027-09-09");
  assert.equal(sent.length, 3);
});
