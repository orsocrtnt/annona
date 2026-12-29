import { APP_NAME } from "@/lib/constants";
import { VAT_EXEMPTION_NOTE } from "@/domains/billing/subscription-vat";
import { LegalDocument, LegalEmail, LegalFacts, LegalSection } from "@/features/legal/legal-document";
import { LEGAL_EDITOR, type LegalEditor } from "@/features/legal/legal-identity";

/** Un champ manquant reste « en cours » et garde le bandeau provisoire ; rempli, les deux disparaissent. */
export function MentionsLegales({ editor = LEGAL_EDITOR }: { editor?: LegalEditor }) {
  return (
    <LegalDocument
      provisional={!editor.phone}
      title="Mentions légales"
      intro={`Qui édite et qui héberge le site et l'application ${APP_NAME}.`}
    >
      <LegalSection title="Éditeur">
        <LegalFacts
          rows={[
            ["Éditeur", `${editor.name}, ${editor.status}`],
            ["Adresse", editor.address],
            ["Immatriculation (SIREN)", editor.siren],
            ["TVA", VAT_EXEMPTION_NOTE],
            ["Téléphone", editor.phone ?? <em>en cours</em>],
            ["E-mail", <LegalEmail key="email" address={editor.email} />],
            ["Directeur de la publication", editor.name],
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
