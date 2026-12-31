/**
 * FACTELEC-1 (étape 2) — envoi réel d'une facture fictive dans le bac à sable de Super PDP, de Burger Queen vers
 * Tricatel, par le même code que l'application (`transmitInvoice`). Aucun accès à la base.
 *
 * `npm run superpdp:essai` : clés `SUPERPDP_*` lues dans `.env.local`, jamais affichées. Un compte de production est
 * refusé avant tout dépôt. À lancer depuis l'Union européenne : Super PDP refuse les dépôts venant d'ailleurs.
 */
import { z } from "zod";
import type { ApprovedPlatform } from "../../src/domains/invoice/facturx/approved-platform";
import type { FacturXSource } from "../../src/domains/invoice/facturx/facturx-mapping";
import { transmitInvoice } from "../../src/domains/invoice/facturx/facturx-transmission";
import { transmissionState } from "../../src/domains/invoice/facturx/transmission-state";
import { createSuperPdpClient } from "../../src/lib/einvoicing/superpdp-client";
import { generateInvoicePdf } from "../../src/lib/pdf/invoice-pdf";

const BASE_URL = "https://api.superpdp.tech";
const DIRECTORY_PREFIX = "0225:";
const WAIT_MS = 5_000;
const MAX_CHECKS = 12;

class Stop extends Error {}

const companySchema = z.object({ env: z.string(), formal_name: z.string(), number: z.string(), address: z.string(), postcode: z.string(), city: z.string(), country: z.string() });
const entriesSchema = z.object({ data: z.array(z.object({ identifier: z.string(), status: z.string(), is_replyto: z.boolean().nullish() })) });
const receivedSchema = z.object({ data: z.array(z.object({ id: z.number(), en_invoice: z.object({ number: z.string() }).nullish() })) });

async function call<T>(schema: z.ZodType<T>, label: string, path: string, init: RequestInit): Promise<T> {
  const response = await fetch(new URL(path, BASE_URL), { ...init, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Stop(`${label} : réponse ${response.status} de Super PDP.`);
  return schema.parse(await response.json());
}

/** Compte du bac à sable relié à une paire de clés. */
async function connect(prefix: string) {
  const id = process.env[`${prefix}_CLIENT_ID`]?.trim();
  const secret = process.env[`${prefix}_CLIENT_SECRET`]?.trim();
  if (!id || !secret) throw new Stop(`${prefix}_CLIENT_ID ou ${prefix}_CLIENT_SECRET est vide dans .env.local.`);
  const { access_token: token } = await call(z.object({ access_token: z.string().min(1) }), `Connexion ${prefix}`, "/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
  });
  const headers = { Authorization: `Bearer ${token}` };
  const company = await call(companySchema, `Compte ${prefix}`, "/v1.beta/companies/me", { headers });
  if (company.env !== "sandbox") throw new Stop(`${prefix} : ce compte n'est pas un bac à sable, rien n'est envoyé.`);
  return { token, headers, company };
}

type Company = z.infer<typeof companySchema>;

function sandboxInvoice(reference: string, seller: Company, buyer: Company, now: Date): FacturXSource {
  return {
    invoice: {
      reference,
      status: "PENDING",
      createdAt: now,
      dueDate: new Date(now.getTime() + 30 * 86_400_000),
      lines: [{ label: "Baguettes tradition", quantity: 100, unitPriceCents: 90, vatRateBasisPoints: 550 }],
      subtotalCents: 9000,
      vatCents: 495,
      totalCents: 9495,
      notes: null,
      orderReference: null,
      deliveryDate: now,
    },
    seller: {
      name: seller.formal_name,
      legalName: seller.formal_name,
      siren: seller.number,
      siret: null,
      email: null,
      billingAddress: seller.address,
      billingPostalCode: seller.postcode,
      billingCity: seller.city,
      country: seller.country,
    },
    einvoicing: {
      // Numéro fictif : clé calculée comme pour un vrai SIREN.
      vatNumber: `FR${String((12 + 3 * (Number(seller.number) % 97)) % 97).padStart(2, "0")}${seller.number}`,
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
    },
    buyer: {
      firstName: buyer.formal_name,
      lastName: "",
      email: "",
      identity: { companyName: buyer.formal_name, siren: buyer.number, vatNumber: undefined, address: buyer.address, postalCode: buyer.postcode, city: buyer.city, countryCode: buyer.country },
      defaultAddress: null,
    },
  };
}

async function main() {
  const seller = await connect("SUPERPDP_BURGERQUEEN");
  const buyer = await connect("SUPERPDP_TRICATEL");
  console.log(`Comptes de test reliés : ${seller.company.formal_name} → ${buyer.company.formal_name}`);

  // L'annuaire public ne connaît pas les entreprises du bac à sable : l'adresse vient du compte de l'acheteur.
  const entries = await call(entriesSchema, "Adresses de l'acheteur", "/v1.beta/directory_entries", { headers: buyer.headers });
  const addresses = entries.data
    .filter((entry) => entry.status === "created" && !entry.is_replyto && entry.identifier.startsWith(DIRECTORY_PREFIX))
    .map((entry) => entry.identifier.slice(DIRECTORY_PREFIX.length));
  console.log(`Adresse de l'acheteur : ${addresses.join(", ") || "aucune"}`);

  const client = createSuperPdpClient({ accessToken: async () => seller.token });
  const platform: ApprovedPlatform = { ...client, directoryAddresses: async () => addresses };
  const now = new Date();
  const reference = `TEST-ORSO-${now.toISOString().slice(0, 19).replace(/\D/g, "")}`;
  const source = sandboxInvoice(reference, seller.company, buyer.company, now);

  const result = await transmitInvoice({
    externalId: reference,
    source,
    alreadyAttempted: false,
    platform,
    now,
    renderClassicPdf: (legal) =>
      generateInvoicePdf({
        reference,
        status: "PENDING",
        createdAt: now,
        dueDate: source.invoice.dueDate,
        paidAt: null,
        amount: 94.95,
        lineItems: [{ label: "Baguettes tradition", amount: 90, quantity: 100 }],
        notes: null,
        orderReference: null,
        company: { name: seller.company.formal_name, email: null, address: seller.company.address, city: seller.company.city },
        customerName: buyer.company.formal_name,
        customerEmail: null,
        footerNote: null,
        companyLogoPng: null,
        legal,
      }),
  });
  if (result.status !== "sent") throw new Stop(`Facture ${reference} non envoyée : ${JSON.stringify(result)}`);
  console.log(`Facture ${reference} déposée, n° ${result.submissionId}`);

  const found = await platform.findSubmission(reference);
  if (found !== result.submissionId) throw new Stop(`Dépôt introuvable par son identifiant Annona (trouvé : ${found}).`);
  console.log("Dépôt retrouvé par son identifiant Annona");

  for (let check = 0; check < MAX_CHECKS; check += 1) {
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    const codes: string[] = [];
    for (let after: string | null = null, more = true; more; ) {
      const page = await platform.events(after);
      codes.push(...page.events.filter((event) => event.submissionId === result.submissionId).map((event) => event.code));
      after = page.events.at(-1)?.id ?? null;
      more = page.hasMore && after !== null;
    }
    const received = await call(receivedSchema, "Factures reçues", "/v1.beta/invoices?direction=in&order=desc&limit=20&expand[]=en_invoice", { headers: buyer.headers });
    const arrived = received.data.some((invoice) => invoice.en_invoice?.number === reference);
    const state = transmissionState(codes);
    console.log(`Statuts : ${codes.join(", ") || "aucun"} → ${state} ; reçue par l'acheteur : ${arrived ? "oui" : "pas encore"}`);
    if (state === "REJECTED" || state === "REFUSED") throw new Stop("La plateforme a rejeté la facture.");
    if (arrived) return;
  }
  throw new Stop("La facture est déposée mais l'acheteur ne l'a pas reçue dans la minute.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Stop ? error.message : error);
  process.exitCode = 1;
});
