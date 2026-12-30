/**
 * FACTELEC-1 — envoi d'une facture à la plateforme agréée (ENF-05, PLA-04). Sans accès base : l'appelant charge la
 * facture, vérifie l'option de l'entreprise et enregistre le résultat.
 *
 * Une facture déposée ne se reprend pas : le doute arrête l'envoi. Après un résultat « uncertain », l'appelant
 * rappelle avec `alreadyAttempted` (après quelques minutes, le temps qu'un dépôt en cours apparaisse) ; le dépôt est
 * alors cherché avant tout nouvel envoi.
 */
import type { ApprovedPlatform } from "@/domains/invoice/facturx/approved-platform";
import { buildFacturXPdf } from "@/domains/invoice/facturx/facturx-document";
import { mapInvoiceToFacturX, type FacturXSource } from "@/domains/invoice/facturx/facturx-mapping";
import type { FacturXIssue } from "@/domains/invoice/facturx/facturx.types";
import type { InvoicePdfLegalMentions } from "@/lib/pdf/invoice-pdf";

export type TransmissionResult =
  | { status: "sent"; submissionId: string }
  /** Rien n'est parti : à corriger par le fournisseur. */
  | { status: "blocked"; errors: FacturXIssue[] }
  /** Rien n'est parti : plateforme injoignable avant le dépôt, à réessayer tel quel. */
  | { status: "retry" }
  /** La plateforme a refusé le dépôt. */
  | { status: "refused"; message: string }
  /** Peut-être déposée : ne jamais renvoyer sans avoir cherché le dépôt. */
  | { status: "uncertain" };

export interface TransmissionInput {
  /** Identifiant de la facture dans Annona : retrouve le dépôt après une réponse perdue. */
  externalId: string;
  source: FacturXSource;
  /** Une tentative précédente a pu aboutir. */
  alreadyAttempted: boolean;
  platform: ApprovedPlatform;
  renderClassicPdf: (legal: InvoicePdfLegalMentions) => Promise<Uint8Array>;
  now: Date;
}

const blocked = (rule: string, message: string): TransmissionResult => ({ status: "blocked", errors: [{ rule, message }] });

/** Adresse par défaut (le SIREN), sinon la seule disponible ; jamais un choix au hasard. */
function chooseAddress(siren: string, addresses: string[]): string | null {
  if (addresses.includes(siren)) return siren;
  return addresses.length === 1 ? addresses[0]! : null;
}

export async function transmitInvoice(input: TransmissionInput): Promise<TransmissionResult> {
  const { externalId, platform, source } = input;

  if (input.alreadyAttempted) {
    try {
      const submissionId = await platform.findSubmission(externalId);
      if (submissionId) return { status: "sent", submissionId };
    } catch {
      return { status: "uncertain" };
    }
  }

  const mapped = mapInvoiceToFacturX(source);
  if (!mapped.ok) return { status: "blocked", errors: mapped.errors };
  const siren = mapped.invoice.buyer.siren;
  if (!siren) {
    return blocked("TL-SIREN-CLIENT", "SIREN du client manquant : la facture électronique est acheminée par ce numéro. À compléter dans la fiche du client (Clients › Identité de facturation).");
  }

  let addresses: string[];
  try {
    addresses = await platform.directoryAddresses(siren);
  } catch {
    return { status: "retry" };
  }
  if (addresses.length === 0) {
    return blocked("TL-ANNUAIRE", `Le client (SIREN ${siren}) n'a pas d'adresse active dans l'annuaire de la facturation électronique : vérifiez son SIREN, ou demandez-lui de choisir une plateforme agréée.`);
  }
  const directoryAddress = chooseAddress(siren, addresses);
  if (!directoryAddress) {
    return blocked("TL-ANNUAIRE-AMBIGU", `Le client (SIREN ${siren}) a plusieurs adresses de facturation électronique : demandez-lui laquelle utiliser.`);
  }

  // Hors des blocs de panne : une erreur de rendu vient d'Annona et doit remonter.
  const document = await buildFacturXPdf({
    source: { ...source, buyer: { ...source.buyer, directoryAddress } },
    renderClassicPdf: input.renderClassicPdf,
    now: input.now,
  });
  if (!document.ok) return { status: "blocked", errors: document.errors };
  const { pdf } = document;

  try {
    const failures = await platform.validate(pdf);
    if (failures.length) return { status: "blocked", errors: failures.map((message) => ({ rule: "TL-CONTROLE", message })) };
  } catch {
    return { status: "retry" };
  }

  try {
    const submission = await platform.submit({ externalId, pdf });
    if (submission.outcome === "accepted") return { status: "sent", submissionId: submission.submissionId };
    if (submission.outcome === "refused") return { status: "refused", message: submission.message };
    return { status: "uncertain" };
  } catch {
    return { status: "uncertain" };
  }
}
