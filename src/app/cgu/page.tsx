import type { Metadata } from "next";
import { APP_NAME } from "@/lib/constants";
import { TERMS } from "@/domains/legal/terms";
import { LegalDocument, LegalLink, LegalList, LegalSection } from "@/features/legal/legal-document";

export const metadata: Metadata = {
  title: `Conditions d'utilisation — ${APP_NAME}`,
  description: `Conditions générales d'utilisation du site, de la démo et de l'application Annona${TERMS.cgu.draft ? " (projet en cours de relecture)" : ""}.`,
};

/** CGU-1 — premier jet des CGU : site, démo et application, pour chaque personne qui s'en sert. */
export default function ConditionsUtilisationPage() {
  return (
    <LegalDocument
      terms={TERMS.cgu}
      title="Conditions générales d'utilisation"
      intro={`Les règles à suivre pour se servir du site, de la démo et de l'application ${APP_NAME}.`}
    >
      <LegalSection title="1. À qui s'adressent ces règles">
        <p>
          À toute personne qui utilise {APP_NAME} : visiteur du site ou de la démo, gérant et équipe d&apos;une entreprise
          abonnée (production, atelier, point de vente, livreurs), et clients professionnels qui passent commande auprès
          d&apos;elle.
        </p>
        <p>
          L&apos;abonnement payé par une entreprise suit en plus les <LegalLink href="/cgv">conditions de vente</LegalLink>.
          L&apos;éditeur est présenté dans les <LegalLink href="/mentions-legales">mentions légales</LegalLink>.
        </p>
      </LegalSection>

      <LegalSection title="2. Votre compte">
        <LegalList
          items={[
            "Un compte est personnel. Ne partagez pas votre mot de passe et prévenez votre gérant ou l'éditeur si quelqu'un d'autre a pu l'utiliser.",
            "Donnez des informations exactes et gardez-les à jour.",
            "Votre entreprise, ou votre fournisseur si vous êtes son client, décide de vos droits et peut fermer votre accès.",
          ]}
        />
      </LegalSection>

      <LegalSection title="3. Commandes">
        <p>
          {APP_NAME} transmet les commandes entre un fournisseur et ses clients professionnels. La vente se fait entre eux :
          l&apos;éditeur n&apos;est ni vendeur, ni acheteur, ni transporteur.
        </p>
        <p>
          Les produits, prix, créneaux, promotions et conditions de livraison sont fixés par le fournisseur. Une commande se
          modifie ou s&apos;annule en ligne jusqu&apos;à l&apos;heure limite affichée ; passé cette heure, adressez-vous au
          fournisseur. Une réclamation sur un produit, une livraison ou une facture se règle aussi avec lui.
        </p>
      </LegalSection>

      <LegalSection title="4. Livreurs">
        <p>
          La position d&apos;un livreur n&apos;est enregistrée que pendant une tournée démarrée, et seule la dernière est
          gardée. Elle sert à suivre la livraison en cours. L&apos;employeur, ou l&apos;entreprise qui confie la tournée, informe
          le livreur de ce suivi avant de l&apos;activer.
        </p>
        <p>
          Une photo d&apos;incident montre la marchandise ou le lieu utile au constat, pas des personnes. N&apos;utilisez pas
          l&apos;application en conduisant.
        </p>
      </LegalSection>

      <LegalSection title="5. Démo">
        <p>
          La démo montre une entreprise fictive, prêtée pour quelques heures puis remise à zéro. N&apos;y saisissez aucune donnée
          réelle : rien n&apos;y est conservé pour vous, et aucune commande n&apos;y est livrée.
        </p>
      </LegalSection>

      <LegalSection title="6. Ce qui est interdit">
        <LegalList
          items={[
            "Accéder ou tenter d'accéder aux données d'une autre entreprise ou d'un autre compte.",
            "Perturber le service, contourner ses protections ou en extraire les données de façon massive.",
            "Copier, revendre ou décompiler le logiciel, sauf dans les cas permis par la loi.",
            "Saisir des contenus illégaux, ou des données sensibles sans rapport avec les commandes et les livraisons.",
          ]}
        />
        <p>
          Un compte qui ne respecte pas ces règles peut être suspendu. La personne en connaît la raison et peut la contester
          auprès de l&apos;éditeur.
        </p>
      </LegalSection>

      <LegalSection title="7. Disponibilité">
        <p>
          L&apos;éditeur fait de son mieux pour garder {APP_NAME} disponible, sans garantir une absence totale
          d&apos;interruption. Les heures d&apos;arrivée et les trajets affichés sont des estimations.
        </p>
      </LegalSection>

      <LegalSection title="8. Données personnelles">
        <p>
          La page <LegalLink href="/confidentialite">Confidentialité</LegalLink> explique quelles données sont traitées,
          pourquoi, et comment exercer vos droits. Pour les données gérées par une entreprise abonnée, adressez-vous
          d&apos;abord à elle.
        </p>
      </LegalSection>

      <LegalSection title="9. Responsabilité">
        <p>
          Chacun répond de l&apos;usage qu&apos;il fait de son compte et de ce qu&apos;il y saisit. L&apos;éditeur répond du
          fonctionnement du service dans les limites prévues par la loi et, pour une entreprise abonnée, par les{" "}
          <LegalLink href="/cgv">conditions de vente</LegalLink>.
        </p>
      </LegalSection>

      <LegalSection title="10. Modifications et droit applicable">
        <p>
          Ces règles peuvent évoluer. Un changement important est annoncé dans l&apos;application ou par e-mail avant de
          s&apos;appliquer. Elles suivent le droit français.
        </p>
      </LegalSection>
    </LegalDocument>
  );
}
