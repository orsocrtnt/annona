import type { Metadata } from "next";
import Link from "next/link";
import { APP_NAME } from "@/lib/constants";
import { DATA_KEPT_AFTER_END_MONTHS } from "@/domains/company/read-only";
import { LegalDocument, LegalEmail, LegalLink, LegalList, LegalSection } from "@/features/legal/legal-document";
import { LEGAL_EDITOR } from "@/features/legal/legal-identity";

export const metadata: Metadata = {
  title: `Confidentialité — ${APP_NAME}`,
  description: "Données traitées par Annona, durées de conservation et vos droits.",
};

export default function ConfidentialitePage() {
  return (
    <LegalDocument
      title="Politique de confidentialité"
      intro={`Ce que ${APP_NAME} collecte sur ce site, pourquoi, et comment exercer vos droits.`}
    >
      <LegalSection title="Responsable du traitement">
        <p>
          L&apos;éditeur du site, présenté dans les{" "}
          <Link href="/mentions-legales" className="font-semibold text-brand underline underline-offset-4">
            mentions légales
          </Link>
          . Pour toute question sur vos données : <LegalEmail address={LEGAL_EDITOR.email} />.
        </p>
      </LegalSection>

      <LegalSection title="Données traitées dans l'application">
        <p>
          Les commandes, livraisons, preuves et positions des livreurs, les messages de support et les coordonnées des
          particuliers qui passent une commande sur mesure sont traités pour le compte des entreprises clientes. Leur cadre est fixé par les{" "}
          <LegalLink href="/cgv">conditions de vente</LegalLink> et leur annexe sur les données personnelles.
        </p>
      </LegalSection>

      <LegalSection title="Hébergement et destinataires">
        <p>
          Les données sont hébergées par Vercel Inc., aux États-Unis (site), et Supabase Pte Ltd, à Singapour (base
          de données, région de Paris). Les e-mails sont envoyés par Resend et les abonnements payés par Stripe. Les cartes et les itinéraires de
          l&apos;application s&apos;appuient sur OpenStreetMap, OpenFreeMap et les services d&apos;adresses et
          d&apos;itinéraires de l&apos;IGN ; les itinéraires sont demandés par nos serveurs, sans votre adresse IP. Ces
          prestataires ne sont pas tous établis dans l&apos;Union européenne. Les données ne sont ni vendues ni
          utilisées à des fins publicitaires.
        </p>
      </LegalSection>

      <LegalSection title="Durée de conservation">
        <LegalList
          items={[
            `Données d'une entreprise cliente (commandes, livraisons, comptes) : pendant l'essai et l'abonnement, puis ${DATA_KEPT_AFTER_END_MONTHS} mois en lecture seule. Elles sont ensuite supprimées.`,
            "Même durée pour les messages envoyés depuis la rubrique Support, les photos d'incident, le journal des actions faites dans l'application, et le nom, le téléphone et les demandes des particuliers (commandes sur mesure).",
            `Essai terminé sans offre choisie : ${DATA_KEPT_AFTER_END_MONTHS} mois après le dernier jour d'essai.`,
            "Factures : 10 ans, durée légale de conservation des pièces comptables, avec ce qui y figure (identité et coordonnées de facturation, livraisons facturées, règlements, logo).",
            "Preuve de l'acceptation de nos conditions (version, date, compte), avec le nom et le logo de l'entreprise : gardée après la suppression des autres données, tant qu'elle peut servir à prouver cet accord.",
            "Position d'un livreur : la dernière seulement, relevée pendant une tournée démarrée.",
          ]}
        />
        <p>
          Avant toute suppression, le gérant est prévenu par e-mail. Elle peut attendre plus longtemps, par exemple si cet e-mail n&apos;a pas
          pu partir, si un paiement ou un abonnement reste ouvert ou si l&apos;accès de l&apos;entreprise est suspendu.
        </p>
        <p>
          Nos hébergeurs et prestataires tiennent aussi leurs propres journaux techniques (connexions, erreurs, envois
          d&apos;e-mails) et d&apos;éventuelles copies de sauvegarde. Ils suivent leurs propres durées, distinctes de celles
          ci-dessus.
        </p>
      </LegalSection>

      <LegalSection title="Cookies et stockage local">
        <p>
          Le site n&apos;utilise aucun traceur publicitaire. Il dépose seulement ce qui est nécessaire à son
          fonctionnement : la session de connexion,
          votre choix de thème clair ou sombre et vos préférences d&apos;affichage. L&apos;application livreur garde
          aussi sur l&apos;appareil les actions en attente d&apos;envoi quand le réseau manque ; elles sont
          effacées dès leur envoi, et au plus tard sept jours après leur création si elles n&apos;ont pas pu partir.
        </p>
        <p>
          Pour connaître la fréquentation, nous comptons chaque jour les pages vues de l&apos;accueil et des tarifs, ainsi que les démos
          lancées. Ces compteurs sont de simples nombres : ils n&apos;utilisent aucun cookie et n&apos;enregistrent ni adresse IP, ni
          identifiant, ni rien qui permette de vous reconnaître.
        </p>
      </LegalSection>

      <LegalSection title="Vos droits">
        <p>
          Vous pouvez demander l&apos;accès à vos données, leur rectification, leur effacement, leur portabilité,
          la limitation de leur traitement ou vous y opposer, en écrivant à <LegalEmail address={LEGAL_EDITOR.email} />. Vous pouvez aussi adresser une réclamation à la CNIL (cnil.fr).
        </p>
      </LegalSection>
    </LegalDocument>
  );
}
