/**
 * FACTELEC-1 — état affiché d'une facture transmise, déduit de tous ses événements dans l'ordre d'arrivée. La
 * plateforme n'a pas de machine à états : le dernier événement parlant l'emporte. Les codes « ppf: » (échanges avec
 * l'administration) et les codes inconnus ne changent rien à l'état.
 */
export type TransmissionState = "SENT" | "DEPOSITED" | "DELIVERED" | "ACCEPTED" | "DISPUTED" | "REFUSED" | "REJECTED" | "PAID";

const STATE_BY_CODE: Record<string, TransmissionState> = {
  "api:uploaded": "SENT",
  "api:validated": "DEPOSITED",
  "fr:200": "DEPOSITED",
  "api:sent": "DEPOSITED",
  "fr:201": "DEPOSITED",
  "fr:202": "DELIVERED",
  "fr:203": "DELIVERED",
  "fr:204": "DELIVERED",
  "fr:209": "DELIVERED",
  "api:acknowledged": "DELIVERED",
  "api:accepted": "DELIVERED",
  "fr:205": "ACCEPTED",
  "fr:211": "ACCEPTED",
  // Approuvée en partie, en litige ou suspendue : le fournisseur doit agir.
  "fr:206": "DISPUTED",
  "fr:207": "DISPUTED",
  "fr:208": "DISPUTED",
  "fr:210": "REFUSED",
  "api:invalid": "REJECTED",
  "api:rejected": "REJECTED",
  "fr:213": "REJECTED",
  "fr:501": "REJECTED",
  "fr:212": "PAID",
};

export function transmissionState(codes: string[]): TransmissionState {
  return codes.reduce<TransmissionState>((state, code) => STATE_BY_CODE[code] ?? state, "SENT");
}
