/**
 * STRIPE-1 (PLA-05) — lecture seule d'un essai ou d'un abonnement terminé (`read-only.ts`), appliquée par la
 * garde commune des API (`requireAuth`) : toute écriture est refusée, sauf la courte liste ci-dessous. Une route ajoutée plus tard
 * est donc refusée par défaut.
 *
 * Restent ouverts : payer, son compte, le support, et la fin de ce qui était déjà commandé (préparer, livrer,
 * annuler, facturer, remettre au client), pour que personne n'attende une commande déjà prise.
 *
 * Module sans dépendance serveur.
 */
import { readOnlyState, type ReadOnlyReason } from "@/domains/company/read-only";
import type { TrialSubject } from "@/domains/company/trial";

export const TRIAL_ENDED_CODE: ReadOnlyReason = "TRIAL_ENDED";

interface OpenWrite {
  prefix: string;
  /** Seulement les adresses qui finissent ainsi (ex. `/cancel`). */
  ending?: string;
  /** Seulement ces méthodes (toutes par défaut). */
  methods?: readonly string[];
}

export const TRIAL_OPEN_WRITES: readonly OpenWrite[] = [
  // Payer, se connecter, son compte, le support, accepter les CGU.
  { prefix: "/api/billing" },
  { prefix: "/api/auth" },
  { prefix: "/api/profile" },
  { prefix: "/api/notifications" },
  { prefix: "/api/native" },
  { prefix: "/api/support" },
  { prefix: "/api/portal/support" },
  { prefix: "/api/portal/notifications" },
  { prefix: "/api/portal/settings" },
  { prefix: "/api/company/terms" },
  // Commandes déjà prises : préparation, tournées, livraison, factures, retrait en point de vente.
  { prefix: "/api/production" },
  { prefix: "/api/rounds" },
  { prefix: "/api/stops" },
  { prefix: "/api/maps" },
  { prefix: "/api/driver" },
  { prefix: "/api/invoices" },
  { prefix: "/api/shop/reception" },
  { prefix: "/api/shop/closing" },
  { prefix: "/api/shop/cakes", ending: "/settle" },
  { prefix: "/api/orders", ending: "/cancel" },
  { prefix: "/api/portal/orders", ending: "/cancel" },
  // Un client peut arrêter sa commande récurrente (elle repartirait sinon dès qu'une offre est prise).
  { prefix: "/api/portal/recurring", methods: ["DELETE"] },
];

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface RequestLine {
  method: string;
  path: string;
}

/** « PUT /api/portal/orders », posé par le middleware ; `null` si absent ou illisible. */
export function parseRequestLine(value: string | null | undefined): RequestLine | null {
  const match = /^([A-Z]+) (\/\S*)$/.exec(value ?? "");
  return match ? { method: match[1]!, path: match[2]! } : null;
}

function isOpenWrite({ method, path }: RequestLine): boolean {
  return TRIAL_OPEN_WRITES.some(
    (open) =>
      (path === open.prefix || path.startsWith(`${open.prefix}/`)) &&
      (!open.ending || path.endsWith(open.ending)) &&
      (!open.methods || open.methods.includes(method))
  );
}

/** Le client d'un fournisseur n'a pas à connaître l'état de son abonnement. */
export const CLIENT_READ_ONLY_MESSAGE = "Les commandes en ligne sont fermées pour le moment. Contactez votre fournisseur.";

export function readOnlyMessage(role: string, reason: ReadOnlyReason): string {
  if (role === "MERCHANT") return CLIENT_READ_ONLY_MESSAGE;
  const what = reason === "TRIAL_ENDED" ? "essai" : "abonnement";
  if (role === "ADMIN") return `Votre ${what} est terminé : Annona est en lecture seule. Choisissez une offre dans Paramètres › Abonnement pour reprendre.`;
  return `L'${what} de votre entreprise est terminé : Annona est en lecture seule. Parlez-en à votre gérant.`;
}

export interface TrialDenial {
  status: 403;
  body: { error: string; success: false; code: ReadOnlyReason };
}

/** Refus d'une écriture quand l'essai ou l'abonnement est terminé ; sinon `null`. */
export function trialWriteDenial(
  request: RequestLine | null,
  subject: { role: string; company: TrialSubject | null | undefined },
  now: Date = new Date()
): TrialDenial | null {
  if (!request || READ_METHODS.has(request.method) || isOpenWrite(request)) return null;
  const readOnly = readOnlyState(subject.company, now);
  if (!readOnly) return null;
  return { status: 403, body: { error: readOnlyMessage(subject.role, readOnly.reason), success: false, code: readOnly.reason } };
}
