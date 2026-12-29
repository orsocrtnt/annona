/**
 * CGU-1 — identité de l'éditeur, reprise par les pages légales. Faits donnés ou confirmés par Orso (adresse et
 * SIREN : 28 décembre 2026 ; e-mail et téléphone : 29 décembre, téléphone à changer plus tard). Ne rien compléter
 * par une hypothèse : un champ inconnu reste « en cours ».
 */
export interface LegalEditor {
  name: string;
  status: string;
  address: string;
  siren: string;
  email: string;
  /** Le changer ici suffit. `null` : la ligne repasse « en cours » et le bandeau provisoire de `/mentions-legales` revient. */
  phone: string | null;
}

export const LEGAL_EDITOR: LegalEditor = {
  name: "Carotenuto - Marchetti Orso",
  status: "entrepreneur individuel (EI)",
  address: "10 traverse de la Gaye, 13009 Marseille, France",
  siren: "952\u00a0788\u00a0123",
  email: "contact@annona.pro",
  phone: "06\u00a024\u00a094\u00a043\u00a018",
};
