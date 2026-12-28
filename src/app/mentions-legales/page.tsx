import type { Metadata } from "next";
import { APP_NAME } from "@/lib/constants";
import { VAT_EXEMPTION_NOTE } from "@/domains/billing/subscription-vat";
import { LegalDocument, LegalFacts, LegalSection } from "@/features/legal/legal-document";
import { LEGAL_EDITOR } from "@/features/legal/legal-identity";

export const metadata: Metadata = {
  title: `Mentions légales — ${APP_NAME}`,
  description: "Éditeur et hébergeurs du site Annona (version provisoire, en cours de validation).",
};

const pending = <em>en cours</em>;

export default function MentionsLegalesPage() {
  return (
    <LegalDocument
      title="Mentions légales"
      intro={`Qui édite et qui héberge le site et l'application ${APP_NAME}.`}
    >
      <LegalSection title="Éditeur">
        <LegalFacts
          rows={[
            ["Éditeur", `${LEGAL_EDITOR.name}, ${LEGAL_EDITOR.status}`],
            ["Adresse", LEGAL_EDITOR.address],
            ["Immatriculation (SIREN)", LEGAL_EDITOR.siren],
            ["TVA", VAT_EXEMPTION_NOTE],
            ["Téléphone", pending],
            ["E-mail", pending],
            ["Directeur de la publication", LEGAL_EDITOR.name],
          ]}
        />
      </LegalSection>

      <LegalSection title="Hébergement">
        <LegalFacts
          rows={[
            ["Site et application", "Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723, États-Unis"],
            [
              "Données de l'application",
              "Supabase Pte Ltd, 65 Chulia Street #38-02/03 OCBC Centre, Singapour 049513 — base de données hébergée dans la région de Paris",
            ],
          ]}
        />
      </LegalSection>

      <LegalSection title="Propriété intellectuelle">
        <p>
          Les textes, l&apos;interface et le logo {APP_NAME} sont protégés. Toute reproduction sans autorisation
          préalable de l&apos;éditeur est interdite.
        </p>
      </LegalSection>
    </LegalDocument>
  );
}
