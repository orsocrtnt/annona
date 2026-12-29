import type { Metadata } from "next";
import { APP_NAME } from "@/lib/constants";
import { VAT_EXEMPTION_NOTE } from "@/domains/billing/subscription-vat";
import {
  PLAN_BEYOND_PRICE_PER_CLIENT,
  PLAN_MAX_ONLINE_CLIENTS_PER_DAY,
  PLAN_ONBOARDING_FEE,
  PLAN_TIER_INFO,
  PLAN_TIERS,
} from "@/domains/company/plan";
import { DATA_KEPT_AFTER_END_MONTHS } from "@/domains/company/read-only";
import { TRIAL_DAYS } from "@/domains/company/trial";
import { TERMS } from "@/domains/legal/terms";
import { LegalDocument, LegalEmail, LegalFacts, LegalLink, LegalList, LegalSection } from "@/features/legal/legal-document";
import { LEGAL_EDITOR } from "@/features/legal/legal-identity";

export const metadata: Metadata = {
  title: `Conditions de vente — ${APP_NAME}`,
  description: `Conditions générales de vente de l'abonnement Annona${TERMS.cgv.draft ? " (projet en cours de relecture)" : ""}.`,
};

/**
 * CGU-1 — premier jet des CGV (décisions d'Orso des 23 et 28 décembre 2026 : essai de 30 jours, au mois sans
 * engagement, pas de remboursement du mois entamé, données gardées 3 mois ; 29 décembre : même durée après un essai
 * sans offre, prélèvement SEPA). Les prix, paliers et durées viennent du
 * code : un changement de règle change la page. Clauses proposées par l'agent, à valider : liste dans `TODO.md`.
 */
export default function ConditionsDeVentePage() {
  return (
    <LegalDocument
      terms={TERMS.cgv}
      title="Conditions générales de vente"
      intro={`Les règles de l'abonnement ${APP_NAME}, entre l'éditeur et l'entreprise qui s'abonne.`}
    >
      <LegalSection title="1. Qui vend, à qui">
        <p>
          {APP_NAME} est vendu par {LEGAL_EDITOR.name}, {LEGAL_EDITOR.status}, SIREN {LEGAL_EDITOR.siren},{" "}
          {LEGAL_EDITOR.address} (« l&apos;éditeur »). Pour le joindre : <LegalEmail address={LEGAL_EDITOR.email} />.
        </p>
        <p>
          Ces conditions s&apos;adressent aux entreprises qui livrent d&apos;autres professionnels et s&apos;abonnent pour leur
          activité (« l&apos;abonné »). Elles ne s&apos;appliquent pas aux consommateurs. Les personnes qui se servent
          d&apos;{APP_NAME} suivent aussi les <LegalLink href="/cgu">conditions d&apos;utilisation</LegalLink>.
        </p>
      </LegalSection>

      <LegalSection title="2. Ce que comprend l'abonnement">
        <p>
          L&apos;abonnement donne accès en ligne à {APP_NAME} : un socle toujours compris et des options au choix. Le contenu du
          socle, les options et les prix sont détaillés sur la page <LegalLink href="/tarifs">Tarifs</LegalLink>. Une option
          marquée « Bientôt disponible » n&apos;est ni vendue ni promise à une date.
        </p>
        <p>L&apos;abonné choisit le palier qui couvre le nombre de clients qu&apos;il livre par jour :</p>
        <LegalList items={PLAN_TIERS.map((tier) => `${PLAN_TIER_INFO[tier].label} : jusqu'à ${PLAN_TIER_INFO[tier].maxClientsPerDay} clients livrés par jour`)} />
        <p>
          Au-delà de {PLAN_MAX_ONLINE_CLIENTS_PER_DAY} clients livrés par jour, le prix augmente de {PLAN_BEYOND_PRICE_PER_CLIENT} €
          par mois et par client en plus, ou se fixe par devis.
        </p>
        <p>
          La mise en service (import du catalogue et des clients, formation) est facultative et facturée à part, de{" "}
          {PLAN_ONBOARDING_FEE.min} à {PLAN_ONBOARDING_FEE.max} € selon le devis.
        </p>
      </LegalSection>

      <LegalSection title="3. Essai gratuit">
        <p>
          Chaque entreprise dispose d&apos;un essai de {TRIAL_DAYS} jours, avec toutes les options disponibles et sans carte
          bancaire. L&apos;essai ne se transforme jamais seul en abonnement payant.
        </p>
        <p>
          Sans offre choisie à la fin de l&apos;essai, {APP_NAME} passe en lecture seule (article 7).
        </p>
      </LegalSection>

      <LegalSection title="4. Prix et paiement">
        <p>
          Les prix sont en euros, par mois. {VAT_EXEMPTION_NOTE}. Si l&apos;éditeur devient redevable de la TVA, elle
          s&apos;ajoute aux prix et l&apos;abonné en est prévenu avant.
        </p>
        <p>
          L&apos;abonnement se paie d&apos;avance, chaque mois, par carte bancaire ou, lorsqu&apos;il est proposé, par prélèvement
          SEPA, avec le moyen de paiement enregistré chez Stripe, prestataire de paiement. {APP_NAME} ne voit ni ne garde les numéros de carte. Les factures sont disponibles dans Paramètres ›
          Abonnement.
        </p>
        <p>
          Un changement d&apos;option ou de palier prend effet tout de suite ; la différence est calculée au prorata des jours
          restants.
        </p>
        <p>
          <strong>Paiement en retard.</strong> L&apos;abonné est prévenu et le paiement est présenté de nouveau ; ses fonctions
          restent ouvertes pendant ces relances. Si la somme reste impayée ensuite, {APP_NAME} passe en lecture seule. Tout
          retard rend exigibles, sans rappel, des pénalités au taux de la Banque centrale européenne majoré de 10 points et
          une indemnité forfaitaire de 40 € pour frais de recouvrement. Aucun escompte n&apos;est accordé pour paiement anticipé.
        </p>
        <p>
          <strong>Changement de prix.</strong> L&apos;abonné est prévenu par e-mail au moins 30 jours avant. S&apos;il refuse, il
          peut résilier avant la date d&apos;application.
        </p>
      </LegalSection>

      <LegalSection title="5. Durée et résiliation">
        <p>
          L&apos;abonnement est mensuel, sans engagement, et se renouvelle chaque mois. L&apos;abonné le résilie quand il veut,
          en ligne, dans Paramètres › Abonnement › Gérer l&apos;abonnement.
        </p>
        <p>
          La résiliation prend effet à la fin du mois déjà payé. L&apos;abonné garde toutes ses fonctions jusque-là. Le mois
          entamé n&apos;est pas remboursé.
        </p>
        <p>
          Un engagement d&apos;un an, avec mise en service offerte, est possible. Il se conclut à part, par un devis signé qui
          fixe ses propres règles de durée et de fin.
        </p>
        <p>
          L&apos;éditeur peut mettre fin à l&apos;abonnement avec un préavis de 30 jours par e-mail ; il rembourse alors les
          jours payés et non utilisés.
        </p>
      </LegalSection>

      <LegalSection title="6. Suspension">
        <p>
          L&apos;éditeur peut suspendre un accès sans attendre en cas de fraude, d&apos;usage illégal ou de risque pour la
          sécurité du service ou des autres abonnés. Il en donne la raison à l&apos;abonné et rétablit l&apos;accès dès que la
          cause a disparu.
        </p>
      </LegalSection>

      <LegalSection title="7. Après la fin : lecture seule, puis suppression">
        <p>
          À la fin de l&apos;abonnement ou d&apos;un essai sans offre, {APP_NAME} passe en lecture seule : plus de nouvelle
          commande ni de modification. Les commandes déjà prises peuvent encore être préparées, livrées, annulées et
          facturées. Les écrans des options payantes ne sont plus accessibles.
        </p>
        <p>
          Après la fin d&apos;un abonnement ou d&apos;un essai sans offre, les données sont gardées {DATA_KEPT_AFTER_END_MONTHS} mois, puis supprimées. Pendant
          ce délai, l&apos;abonné peut reprendre une offre et retrouver ses données, ou en télécharger une copie depuis
          Paramètres › Abonnement, dans un format courant et lisible par machine, sans frais. Les photos lui sont remises sur
          demande.
        </p>
        <p>
          Les factures ne sont pas supprimées avec le reste : elles sont conservées 10 ans, durée légale. L&apos;abonné reste
          responsable de la conservation des siennes et doit en télécharger une copie avant la suppression de ses données.
        </p>
      </LegalSection>

      <LegalSection title="8. Engagements de l'éditeur">
        <LegalList
          items={[
            "Fournir le service avec soin, le maintenir et corriger les défauts signalés. C'est une obligation de moyens.",
            "Prévenir avant une interruption programmée, quand c'est possible, et la placer en dehors des heures de préparation et de livraison.",
            "Répondre aux demandes envoyées par la rubrique Support de l'application.",
            "Protéger les données confiées et les séparer de celles des autres abonnés.",
          ]}
        />
        <p>Aucun taux de disponibilité ni délai de réponse chiffré n&apos;est garanti, sauf accord écrit.</p>
      </LegalSection>

      <LegalSection title="9. Engagements de l'abonné">
        <LegalList
          items={[
            "Donner des informations exactes et tenir à jour ses accès : retirer sans tarder ceux des personnes qui le quittent.",
            "Rester responsable de ses produits, de ses prix, de ses livraisons, de ses factures et de ses relations avec ses clients : la vente se fait entre eux, sans l'éditeur.",
            "Vérifier les mentions, montants et taux de TVA des factures qu'il émet avec l'application.",
            "Informer ses salariés et livreurs, avant de l'activer, du suivi de position pendant les tournées, et respecter ses obligations d'employeur.",
            "Garder un moyen de travailler en cas de panne d'Internet ou du service, par exemple une liste imprimée des livraisons du jour.",
          ]}
        />
      </LegalSection>

      <LegalSection title="10. Données et propriété">
        <p>
          Les données saisies par l&apos;abonné et ses clients lui appartiennent. L&apos;éditeur ne les utilise que pour fournir
          le service, et ne les vend pas.
        </p>
        <p>
          Le logiciel, la marque et les textes d&apos;{APP_NAME} restent la propriété de l&apos;éditeur. L&apos;abonnement donne
          un droit d&apos;usage pendant sa durée, pour l&apos;activité de l&apos;abonné, sans droit de copie ni de revente.
        </p>
      </LegalSection>

      <LegalSection title="11. Responsabilité">
        <p>
          L&apos;éditeur répond des dommages directs causés par sa faute. Il ne répond pas des dommages indirects, comme une
          perte de chiffre d&apos;affaires, de clientèle ou de marchandises, ni des pannes d&apos;Internet, des opérateurs ou du
          matériel de l&apos;abonné.
        </p>
        <p>
          Sa responsabilité totale, sur douze mois, est limitée aux sommes payées par l&apos;abonné pendant les douze mois
          précédant le dommage. Cette limite ne s&apos;applique ni à une faute lourde ou intentionnelle, ni aux dommages
          corporels, ni lorsque la loi l&apos;interdit.
        </p>
        <p>
          Aucune des parties n&apos;est responsable d&apos;un retard dû à un cas de force majeure au sens de l&apos;article 1218
          du Code civil.
        </p>
      </LegalSection>

      <LegalSection title="12. Modification de ces conditions">
        <p>
          L&apos;abonné est prévenu par e-mail au moins 30 jours avant l&apos;application d&apos;une nouvelle version. S&apos;il
          la refuse, il peut résilier avant cette date ; la version précédente s&apos;applique jusque-là.
        </p>
      </LegalSection>

      <LegalSection title="13. Droit applicable et litiges">
        <p>
          Ces conditions suivent le droit français. En cas de désaccord, les parties cherchent d&apos;abord une solution
          amiable. À défaut, le litige est porté devant les tribunaux français compétents.
        </p>
      </LegalSection>

      <LegalSection title="Annexe : données personnelles traitées pour l'abonné">
        <p>
          Pour les données de ses clients, de ses salariés et de ses livreurs, l&apos;abonné est responsable du traitement et
          l&apos;éditeur est son sous-traitant, au sens de l&apos;article 28 du RGPD.
        </p>
        <LegalFacts
          rows={[
            ["Objet", "Commandes, préparation, livraisons, factures, avis aux clients et support"],
            ["Durée", `Celle de l'essai et de l'abonnement, puis ${DATA_KEPT_AFTER_END_MONTHS} mois`],
            ["Personnes", "Clients de l'abonné et leurs contacts, particuliers qui passent une commande sur mesure, salariés, livreurs"],
            [
              "Données",
              "Nom, coordonnées professionnelles, adresses et consignes de livraison, commandes, factures, comptes et droits, position du livreur pendant une tournée démarrée, photos d'incident, messages de support, journal des actions, nom, téléphone et demandes des particuliers (allergies comprises, si elles sont indiquées)",
            ],
          ]}
        />
        <p>L&apos;éditeur s&apos;engage à :</p>
        <LegalList
          items={[
            "traiter ces données seulement pour fournir le service et sur les instructions de l'abonné ;",
            "en réserver l'accès aux personnes qui en ont besoin, tenues à la confidentialité ;",
            "les protéger : accès par rôle, séparation entre entreprises, échanges chiffrés ;",
            "aider l'abonné à répondre aux demandes des personnes et à ses propres obligations ;",
            "le prévenir sans délai injustifié, et au plus tard 48 heures après l'avoir constatée, d'une violation de ses données ;",
            "lui remettre une copie de ses données sur demande, puis les supprimer au terme prévu à l'article 7 ;",
            "lui fournir les informations qui prouvent le respect de ces engagements et permettre un audit raisonnable.",
          ]}
        />
        <p>
          L&apos;abonné autorise l&apos;éditeur à faire appel aux prestataires suivants. Il est prévenu 30 jours avant
          l&apos;ajout ou le remplacement de l&apos;un d&apos;eux et peut s&apos;y opposer en résiliant.
        </p>
        <LegalFacts
          rows={[
            ["Vercel", "Hébergement de l'application"],
            ["Supabase", "Base de données, comptes et fichiers, région de Paris"],
            ["Resend", "Envoi des e-mails"],
            ["IGN (Géoplateforme)", "Recherche d'adresses et calcul des trajets"],
            ["OpenFreeMap, OpenStreetMap", "Fonds de carte"],
            ["Apple, Google, Mozilla, Microsoft", "Acheminement des notifications, si elles sont activées"],
          ]}
        />
        <p>
          Stripe traite les données de paiement de l&apos;abonné pour ses propres obligations. Certains prestataires et certains
          accès d&apos;administration se situent hors de l&apos;Espace économique européen ; ces transferts doivent reposer sur les
          garanties prévues par le RGPD, comme les clauses contractuelles types de la Commission européenne.
        </p>
      </LegalSection>
    </LegalDocument>
  );
}
