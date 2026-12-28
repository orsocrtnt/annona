/**
 * CGU-1 (PLA-05, ENF-04) — acceptation des CGU à l'inscription et des CGV au paiement : rien tant que le texte est
 * un projet ; une fois publié, case obligatoire côté serveur, version, date et compte gardés avec l'entreprise.
 * Conservation après la suppression des données : `tests/db/company-erasure.test.ts`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import type { CompanyAdminDb } from "../src/domains/admin/company-admin.service";
import { signUpCompanyWithEmail, signUpCompanyWithGoogle } from "../src/domains/auth/company-signup.service";
import { createCheckoutSession, type StripeBillingClient } from "../src/domains/billing/stripe-billing.service";
import { acceptedTermsField, termsAcceptance, withTermsAcceptance, TERMS, TERMS_REQUIRED_MESSAGE, type Terms, type TermsAcceptance } from "../src/domains/legal/terms";
import { recordTermsAcceptance } from "../src/domains/legal/terms-acceptance.service";
import { checkoutRequestSchema, planChoiceSchema } from "../src/lib/billing/billing-request";
import { companySignupSchema } from "../src/lib/validations/auth";
import { createMemoryDb } from "./helpers/memory-db";

type Row = Record<string, unknown>;
const DRAFT: Terms = { cgu: { version: "2027-01-05", draft: true }, cgv: { version: "2027-01-06", draft: true } };
const PUBLISHED: Terms = { cgu: { version: "2027-01-05", draft: false }, cgv: { version: "2027-01-06", draft: false } };
const NOW = new Date("2027-01-10T09:00:00.000Z");

function fixture() {
  const tables: Record<string, Row[]> = {
    company: [{ id: "A", name: "Fournil A", slug: "fournil-a", status: "TRIAL", settings: { units: ["kg"] }, updatedAt: new Date("2027-01-01T00:00:00Z") }],
    role: [{ id: "rAdmin", slug: "admin", name: "Administrateur", systemRole: "ADMIN" }],
    user: [],
    slot: [],
    auditLog: [],
  };
  return { tables, db: createMemoryDb(tables), accepted: (id: string) => (tables.company!.find((row) => row.id === id)!.settings as { termsAccepted?: TermsAcceptance[] }).termsAccepted };
}

function checkoutStripe() {
  const sessions: Row[] = [];
  const stripe = {
    customers: { create: async () => ({ id: "cus_new" }) },
    prices: { list: async ({ lookup_keys }: { lookup_keys: string[] }) => ({ data: lookup_keys.map((key) => ({ id: `price_${key}`, lookup_key: key })) }) },
    checkout: { sessions: { create: async (params: Row) => (sessions.push(params), { url: "https://checkout.stripe.test/s" }) } },
  } as unknown as StripeBillingClient;
  return { stripe, sessions };
}

test("CGU-1 : texte en projet = case sans effet ; texte publié = case obligatoire, jamais supposée", () => {
  for (const document of ["cgu", "cgv"] as const) {
    for (const value of [undefined, false, true]) assert.equal(acceptedTermsField(document, DRAFT).safeParse(value).success, true);
    for (const value of [undefined, false, "true", 1, null]) assert.equal(acceptedTermsField(document, PUBLISHED).safeParse(value).success, false, String(value));
    assert.equal(acceptedTermsField(document, PUBLISHED).safeParse(true).success, true);
    // Case absente de la requête : zod ignore les erreurs d'un champ facultatif manquant, le refus doit tenir quand même.
    assert.equal(z.object({ acceptTerms: acceptedTermsField(document, PUBLISHED) }).safeParse({}).success, false, "case omise");
    assert.equal(z.object({ acceptTerms: acceptedTermsField(document, DRAFT) }).safeParse({}).success, true);
    assert.equal(acceptedTermsField(document, PUBLISHED).safeParse(false).error!.issues[0]!.message, TERMS_REQUIRED_MESSAGE[document]);
  }
});

test("CGU-1 : inscription et paiement lisent la case du bon texte, le changement d'offre ne la demande pas", () => {
  const signup = { companyName: "Fournil", firstName: "Lou", lastName: "Martin" };
  const choice = { tier: "start", options: [] };
  assert.equal(companySignupSchema.safeParse(signup).success, TERMS.cgu.draft);
  assert.equal(companySignupSchema.safeParse({ ...signup, acceptTerms: true }).success, true);
  assert.equal(checkoutRequestSchema.safeParse(choice).success, TERMS.cgv.draft);
  assert.deepEqual(checkoutRequestSchema.parse({ ...choice, acceptTerms: true }), choice, "la case ne part pas chez Stripe");
  assert.equal(planChoiceSchema.safeParse(choice).success, true);
});

test("CGU-1 : inscription par e-mail et avec Google, version et date gardées avec l'entreprise", async () => {
  const { tables, db, accepted } = fixture();
  const admin = db as unknown as CompanyAdminDb;
  const auth = { signUp: async () => ({ kind: "created" as const, authId: "auth-new" }), remove: async () => {} };
  const input = { companyName: "Fournil du Port", firstName: "Lou", lastName: "Martin" };
  const google = { authId: "auth-google", email: "chef@gmail.test", emailConfirmed: true, providers: ["google"] };
  await signUpCompanyWithEmail({ ...input, email: "lou@fournil.test", password: "Secret123" }, { db: admin, auth, terms: PUBLISHED });
  const { companyId } = await signUpCompanyWithGoogle({ ...input, companyName: "Pains de Léa" }, google as never, { db: admin, terms: PUBLISHED });
  for (const id of [tables.company!.find((row) => row.name === "Fournil du Port")!.id as string, companyId]) {
    const [entry, ...others] = accepted(id)!;
    assert.deepEqual([entry!.document, entry!.version, entry!.userId, others.length], ["cgu", "2027-01-05", null, 0]);
    assert.ok(Math.abs(Date.now() - Date.parse(entry!.acceptedAt)) < 60_000);
  }
  const draft = await signUpCompanyWithGoogle({ ...input, companyName: "Projet" }, { ...google, authId: "auth-2", email: "autre@gmail.test" } as never, { db: admin, terms: DRAFT });
  assert.equal(accepted(draft.companyId), undefined, "personne n'accepte un texte provisoire");
});

test("CGU-1 PLA-05 : paiement, CGV gardées avec le compte et au journal ; rien en projet ni si Stripe refuse", async () => {
  const { tables, db, accepted } = fixture();
  const actor = { companyId: "A", userId: "u1", email: null };
  const choice = { tier: "start" as const, options: [] };
  const pay = (stripe: StripeBillingClient, terms: Terms) => createCheckoutSession(stripe, actor, choice, "http://app.test", db as never, "franchise", terms);
  await pay(checkoutStripe().stripe, DRAFT);
  assert.equal(accepted("A"), undefined);

  const broken = { ...checkoutStripe().stripe, checkout: { sessions: { create: async () => { throw new Error("stripe"); } } } } as unknown as StripeBillingClient;
  await assert.rejects(pay(broken, PUBLISHED));
  assert.equal(accepted("A"), undefined);

  const { stripe, sessions } = checkoutStripe();
  assert.equal((await pay(stripe, PUBLISHED)).url, "https://checkout.stripe.test/s");
  assert.equal(sessions.length, 1);
  const [entry] = accepted("A")!;
  assert.deepEqual([entry!.document, entry!.version, entry!.userId], ["cgv", "2027-01-06", "u1"]);
  const settings = tables.company![0]!.settings as Row;
  assert.deepEqual(settings.units, ["kg"], "les autres réglages restent");
  assert.ok(settings.plan, "le client Stripe enregistré juste avant reste");
  const logs = tables.auditLog!.filter((row) => row.entityType === "Terms");
  assert.deepEqual(logs.map((row) => [row.companyId, row.actorId, row.entityId, row.action, row.after]), [["A", "u1", "cgv", "ACCEPTED", { version: "2027-01-06", acceptedAt: entry!.acceptedAt }]]);
});

test("CGU-1 : une nouvelle version s'ajoute, la même remplace ; entreprise inconnue refusée", async () => {
  const first = termsAcceptance("cgv", "u1", NOW, PUBLISHED)!;
  const again = { ...first, acceptedAt: "2027-02-01T09:00:00.000Z", userId: "u2" };
  const newer = { ...first, version: "2027-06-01" };
  const cgu = termsAcceptance("cgu", null, NOW, PUBLISHED)!;
  const settings = [first, cgu, again, newer].reduce<Record<string, unknown>>(withTermsAcceptance, { units: ["kg"] });
  assert.deepEqual(settings, { units: ["kg"], termsAccepted: [cgu, again, newer] });
  const { db } = fixture();
  await assert.rejects(recordTermsAcceptance(db as never, { companyId: "absente", userId: "u1", document: "cgv", now: NOW, terms: PUBLISHED }), { status: 404 });
});
