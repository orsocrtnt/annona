/**
 * FACTELEC-1 — contrat d'une plateforme agréée, indépendant de Super PDP : le domaine ne connaît que cette
 * interface, le client HTTP l'implémente (src/lib/einvoicing/superpdp-client.ts), les tests en ont une fausse.
 * Toute méthode de lecture lève une erreur si la plateforme ne répond pas.
 */

export type PlatformSubmission =
  | { outcome: "accepted"; submissionId: string }
  /** Refus net : la plateforme n'a rien gardé. */
  | { outcome: "refused"; message: string }
  /** Réponse perdue (délai, coupure, erreur 5xx) : la facture est peut-être déposée. */
  | { outcome: "uncertain" };

export interface PlatformEvent {
  id: string;
  submissionId: string;
  /** Code brut de la plateforme (ex. « fr:210 »), gardé tel quel. */
  code: string;
  /** Motif lisible (refus, rejet), s'il est fourni. */
  reason: string | null;
  createdAt: Date;
}

export interface ApprovedPlatform {
  /** Adresses actives d'une entreprise dans l'annuaire, sans le préfixe « 0225: » ; vide = client injoignable. */
  directoryAddresses(siren: string): Promise<string[]>;
  /** Contrôle officiel avant dépôt : messages d'échec, vide si la facture est valide. */
  validate(pdf: Uint8Array): Promise<string[]>;
  submit(input: { externalId: string; pdf: Uint8Array }): Promise<PlatformSubmission>;
  /** Retrouve un dépôt par l'identifiant Annona ; `null` s'il n'existe pas. */
  findSubmission(externalId: string): Promise<string | null>;
  /** Événements postérieurs à `afterId`, du plus ancien au plus récent. */
  events(afterId: string | null): Promise<{ events: PlatformEvent[]; hasMore: boolean }>;
}
