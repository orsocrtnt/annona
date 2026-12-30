/**
 * FACTELEC-1 — envoi d'une facture à la plateforme agréée (ENF-05, PLA-04), avec une fausse plateforme en mémoire :
 * rien ne part sans facture complète et client joignable, et une facture ne part jamais deux fois.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import type { FacturXSource } from "../src/domains/invoice/facturx/facturx-mapping";
import { transmitInvoice } from "../src/domains/invoice/facturx/facturx-transmission";
import { generateInvoicePdf } from "../src/lib/pdf/invoice-pdf";
import { fakeApprovedPlatform } from "./helpers/fake-approved-platform";

const BUYER = "552100554";

// Entreprise et client fictifs.
function source(overrides: { invoice?: Partial<FacturXSource["invoice"]>; buyerSiren?: string | null; einvoicing?: Partial<FacturXSource["einvoicing"]> } = {}): FacturXSource {
  return {
    invoice: {
      reference: "FAC-2026-0042",
      status: "PENDING",
      createdAt: new Date("2026-10-27T09:00:00Z"),
      dueDate: new Date("2026-11-26T09:00:00Z"),
      lines: [{ label: "Baguettes tradition", quantity: 100, unitPriceCents: 90, vatRateBasisPoints: 550 }],
      subtotalCents: 9000,
      vatCents: 495,
      totalCents: 9495,
      notes: null,
      orderReference: null,
      ...overrides.invoice,
    },
    seller: {
      name: "Boulangerie Fictive",
      legalName: "Boulangerie Fictive SAS",
      siren: "732829320",
      siret: "73282932000074",
      email: "facturation@boulangerie.test",
      billingAddress: "12 rue de l'Exemple",
      billingPostalCode: "75011",
      billingCity: "Paris",
      country: "FR",
    },
    einvoicing: {
      vatNumber: "FR44732829320",
      taxRegistrationId: undefined,
      legalForm: undefined,
      shareCapital: undefined,
      rcs: undefined,
      iban: undefined,
      bic: undefined,
      paymentTermsText: undefined,
      vatExemptionReason: undefined,
      latePenaltyText: "Pénalités de retard : trois fois le taux d'intérêt légal.",
      earlyPaymentDiscountText: "Pas d'escompte pour paiement anticipé.",
      ...overrides.einvoicing,
    },
    buyer: {
      firstName: "Restaurant Fictif",
      lastName: "",
      email: "compta@restaurant.test",
      identity: {
        companyName: "Restaurant Fictif SARL",
        siren: overrides.buyerSiren === null ? undefined : (overrides.buyerSiren ?? BUYER),
        vatNumber: undefined,
        address: "3 avenue Fictive",
        postalCode: "69002",
        city: "Lyon",
        countryCode: "FR",
      },
      defaultAddress: null,
    },
  };
}

function transmit(fake: ReturnType<typeof fakeApprovedPlatform>, input: Partial<Parameters<typeof transmitInvoice>[0]> = {}) {
  return transmitInvoice({
    externalId: "inv_42",
    source: source(),
    alreadyAttempted: false,
    platform: fake.platform,
    now: new Date("2026-10-27T10:00:00Z"),
    renderClassicPdf: (legal) =>
      generateInvoicePdf({
        reference: "FAC-2026-0042",
        status: "PENDING",
        createdAt: new Date("2026-10-27T09:00:00Z"),
        dueDate: new Date("2026-11-26T09:00:00Z"),
        paidAt: null,
        amount: 94.95,
        lineItems: [{ label: "Baguettes tradition", amount: 0.9, quantity: 100 }],
        notes: null,
        orderReference: null,
        company: { name: "Boulangerie Fictive SAS", email: null, address: null, city: null },
        customerName: "Restaurant Fictif",
        customerEmail: null,
        footerNote: null,
        companyLogoPng: null,
        legal,
      }),
    ...input,
  });
}

/** Adresse d'annuaire de l'acheteur dans le factur-x.xml réellement déposé. */
async function depositedBuyerAddress(pdf: Uint8Array): Promise<string | undefined> {
  const document = await PDFDocument.load(pdf);
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || !(object.dict instanceof PDFDict)) continue;
    if (object.dict.get(PDFName.of("Type")) !== PDFName.of("EmbeddedFile")) continue;
    const compressed = object.dict.get(PDFName.of("Filter")) === PDFName.of("FlateDecode");
    const xml = Buffer.from(compressed ? inflateSync(object.contents) : object.contents).toString("utf8");
    return [...xml.matchAll(/<ram:URIID schemeID="0225">([^<]+)</g)][1]?.[1];
  }
  return undefined;
}

const reachable = { [BUYER]: [BUYER] };

test("une facture complète pour un client joignable est déposée une fois, sous l'identifiant Annona", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable });
  assert.deepEqual(await transmit(fake), { status: "sent", submissionId: "1" });
  assert.deepEqual(fake.calls, ["directory", "validate", "submit"]);
  assert.equal(fake.deposits[0]!.externalId, "inv_42");
  assert.equal(Buffer.from(fake.deposits[0]!.pdf.slice(0, 5)).toString(), "%PDF-");
});

test("client sans SIREN : rien ne part et le message dit où le compléter", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable });
  const result = await transmit(fake, { source: source({ buyerSiren: null }) });
  assert.ok(result.status === "blocked");
  assert.deepEqual(result.errors.map((error) => error.rule), ["TL-SIREN-CLIENT"]);
  assert.match(result.errors[0]!.message, /fiche du client/);
  assert.deepEqual(fake.calls, []);
});

test("mentions du fournisseur manquantes : rien ne part, aucun appel à la plateforme", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable });
  const result = await transmit(fake, { source: source({ einvoicing: { latePenaltyText: undefined } }) });
  assert.ok(result.status === "blocked");
  assert.deepEqual(result.errors.map((error) => error.rule), ["TL-FR-PENALITES"]);
  assert.deepEqual(fake.calls, []);
});

test("brouillon ou facture annulée : jamais transmis", async () => {
  for (const status of ["DRAFT", "CANCELLED"]) {
    const fake = fakeApprovedPlatform({ directory: reachable });
    const result = await transmit(fake, { source: source({ invoice: { status } }) });
    assert.ok(result.status === "blocked");
    assert.deepEqual(result.errors.map((error) => error.rule), ["TL-STATUT"]);
    assert.deepEqual(fake.calls, []);
  }
});

test("client absent de l'annuaire : rien ne part", async () => {
  const fake = fakeApprovedPlatform({ directory: {} });
  const result = await transmit(fake);
  assert.ok(result.status === "blocked");
  assert.deepEqual(result.errors.map((error) => error.rule), ["TL-ANNUAIRE"]);
  assert.deepEqual(fake.calls, ["directory"]);
});

test("plusieurs adresses : celle du SIREN est choisie, même si elle n'est pas la première", async () => {
  const fake = fakeApprovedPlatform({ directory: { [BUYER]: [`${BUYER}_55210055400013`, BUYER] } });
  assert.equal((await transmit(fake)).status, "sent");
  assert.equal(await depositedBuyerAddress(fake.deposits[0]!.pdf), BUYER);
});

test("une seule adresse, différente du SIREN : elle est utilisée", async () => {
  const fake = fakeApprovedPlatform({ directory: { [BUYER]: [`${BUYER}_55210055400013`] } });
  assert.equal((await transmit(fake)).status, "sent");
  assert.equal(await depositedBuyerAddress(fake.deposits[0]!.pdf), `${BUYER}_55210055400013`);
});

test("plusieurs adresses sans adresse par défaut : l'envoi s'arrête au lieu de choisir au hasard", async () => {
  const fake = fakeApprovedPlatform({ directory: { [BUYER]: [`${BUYER}_A`, `${BUYER}_B`] } });
  const result = await transmit(fake);
  assert.ok(result.status === "blocked");
  assert.deepEqual(result.errors.map((error) => error.rule), ["TL-ANNUAIRE-AMBIGU"]);
  assert.equal(fake.deposits.length, 0);
});

test("contrôle officiel en échec : la facture n'est pas déposée et les règles sont rendues", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable, failures: ["BR-FR-08/BT-23 : cadre absent"] });
  const result = await transmit(fake);
  assert.ok(result.status === "blocked");
  assert.deepEqual(result.errors, [{ rule: "TL-CONTROLE", message: "BR-FR-08/BT-23 : cadre absent" }]);
  assert.equal(fake.deposits.length, 0);
});

test("plateforme en panne avant le dépôt : à réessayer, rien n'est parti", async () => {
  for (const down of ["directory", "validate"] as const) {
    const fake = fakeApprovedPlatform({ directory: reachable, down });
    assert.deepEqual(await transmit(fake), { status: "retry" });
    assert.equal(fake.deposits.length, 0);
  }
});

test("dépôt refusé par la plateforme : le motif est rendu", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable, refuse: "SIREN vendeur non autorisé" });
  assert.deepEqual(await transmit(fake), { status: "refused", message: "SIREN vendeur non autorisé" });
});

test("réponse perdue pendant le dépôt : résultat incertain, puis la reprise retrouve le dépôt sans renvoyer", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable, loseSubmitResponse: true });
  assert.deepEqual(await transmit(fake), { status: "uncertain" });
  assert.deepEqual(await transmit(fake, { alreadyAttempted: true }), { status: "sent", submissionId: "1" });
  assert.equal(fake.deposits.length, 1, "une facture ne part jamais deux fois");
});

test("panne pendant le dépôt : résultat incertain, jamais « à réessayer »", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable, down: "submit" });
  assert.deepEqual(await transmit(fake), { status: "uncertain" });
});

test("reprise après une tentative qui n'avait rien déposé : la facture part", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable });
  assert.deepEqual(await transmit(fake, { alreadyAttempted: true }), { status: "sent", submissionId: "1" });
  assert.deepEqual(fake.calls, ["find", "directory", "validate", "submit"]);
});

test("reprise impossible à vérifier : on ne renvoie pas à l'aveugle", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable, down: "find" });
  assert.deepEqual(await transmit(fake, { alreadyAttempted: true }), { status: "uncertain" });
  assert.deepEqual(fake.calls, ["find"]);
});

test("erreur interne de rendu du PDF : elle remonte au lieu de passer pour une panne de la plateforme", async () => {
  const fake = fakeApprovedPlatform({ directory: reachable });
  await assert.rejects(transmit(fake, { renderClassicPdf: async () => { throw new Error("RENDU"); } }), /RENDU/);
  assert.equal(fake.deposits.length, 0);
});
