/**
 * CGU-1 — conditions en vigueur, et preuve de leur acceptation.
 *
 * Tant qu'un texte est un projet (`draft`), sa page le dit, aucune case n'est affichée et rien n'est enregistré :
 * personne n'accepte un texte provisoire. CGU et CGV relues et validées par Orso, publiées le 28 décembre 2026 ;
 * CGV du 29 décembre : durée après un essai sans offre, prélèvement SEPA, adresse de contact.
 * Un texte publié ne se modifie pas sans nouvelle version (date du jour en `version`).
 *
 * Module sans dépendance serveur : lu aussi par le navigateur (pages, inscription, écran Abonnement).
 */
import { z } from "zod";

/** `cgu` : conditions d'utilisation, à l'inscription. `cgv` : conditions de vente, au paiement. */
export type TermsDocument = "cgu" | "cgv";

export interface TermsInfo {
  /** Date de la version (AAAA-MM-JJ). */
  version: string;
  draft: boolean;
}
export type Terms = Record<TermsDocument, TermsInfo>;

export const TERMS: Terms = {
  cgu: { version: "2026-12-28", draft: false },
  cgv: { version: "2026-12-29", draft: false },
};

export const TERMS_REQUIRED_MESSAGE: Record<TermsDocument, string> = {
  cgu: "Acceptez les conditions d'utilisation pour créer votre compte.",
  cgv: "Acceptez les conditions de vente pour payer.",
};

/**
 * Case envoyée par le formulaire : obligatoire dès que le texte est publié, sans effet avant. Absente = non cochée :
 * avec `optional()`, zod laisserait passer une requête sans ce champ.
 */
export function acceptedTermsField(document: TermsDocument, terms: Terms = TERMS) {
  return z.boolean().default(false).refine((accepted) => terms[document].draft || accepted === true, TERMS_REQUIRED_MESSAGE[document]);
}

export interface TermsAcceptance {
  document: TermsDocument;
  version: string;
  acceptedAt: string;
  /** `null` à l'inscription : le compte naît en même temps que l'entreprise, c'est son premier administrateur. */
  userId: string | null;
}

/** Acceptation à enregistrer, ou `null` si le texte n'est encore qu'un projet. */
export function termsAcceptance(document: TermsDocument, userId: string | null, now: Date, terms: Terms = TERMS): TermsAcceptance | null {
  if (terms[document].draft) return null;
  return { document, version: terms[document].version, acceptedAt: now.toISOString(), userId };
}

function acceptances(settings: unknown): TermsAcceptance[] {
  const list = (settings as { termsAccepted?: unknown } | null | undefined)?.termsAccepted;
  return Array.isArray(list) ? (list as TermsAcceptance[]) : [];
}

/** Dernière acceptation enregistrée pour ce texte, toutes versions confondues. */
export function lastAcceptance(document: TermsDocument, settings: unknown): TermsAcceptance | null {
  return acceptances(settings).filter((entry) => entry?.document === document).at(-1) ?? null;
}

/** L'entreprise a-t-elle accepté la version en vigueur ? Un projet n'est demandé à personne. */
export function termsAccepted(document: TermsDocument, settings: unknown, terms: Terms = TERMS): boolean {
  return terms[document].draft || acceptances(settings).some((entry) => entry?.document === document && entry.version === terms[document].version);
}

/** Réglages de l'entreprise avec cette acceptation (`settings.termsAccepted`) : la dernière de chaque version est gardée. */
export function withTermsAcceptance(settings: Record<string, unknown>, acceptance: TermsAcceptance): Record<string, unknown> {
  const others = acceptances(settings).filter((entry) => entry.document !== acceptance.document || entry.version !== acceptance.version);
  return { ...settings, termsAccepted: [...others, acceptance] };
}
