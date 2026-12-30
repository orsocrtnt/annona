import Link from "next/link";
import type { ReactNode } from "react";
import { SUPPORT_EMAIL } from "@/lib/constants";
import { VisitCounter } from "./visit-counter";
import { VitrineHeroAndDay } from "./vitrine-day";
import { VitrineNav } from "./vitrine-nav";
import { VitrinePricingTeaser } from "./vitrine-pricing-teaser";
import "./vitrine.css";

const GAINS: Array<[string, string]> = [
  ["Du temps gagné chaque jour", "Plus d'appels ni de messages à recopier. Vos clients saisissent eux-mêmes leurs commandes."],
  ["Ni surproduction, ni rupture", "Vous produisez le total réel des commandes. Moins d'invendus, aucun client servi à moitié."],
  ["Des trajets plus courts", "L'ordre des arrêts est calculé pour raccourcir la tournée, à partir des vrais temps de trajet."],
  ["Chaque arrêt à la bonne place", "Chaque livraison ajoute le moins de détour possible, en respectant créneaux promis et capacité du véhicule."],
  ["Aucune commande oubliée", "Tout est enregistré dans l'application. Rien ne se perd entre un SMS, un répondeur et un post-it."],
  ["Une vision claire des livraisons", "Vous voyez en direct ce qui est commandé, préparé, en route et livré."],
  ["Prêt pour la facture électronique", "Factures au format Factur-X, celui de la réforme, à transmettre par la plateforme agréée de votre choix."],
  ["Des factures sans ressaisie", "Elles se préparent par période à partir des livraisons faites. Plus de bons à recopier."],
];

const ROLES: Array<[string, string, string]> = [
  ["Client", "Commander en une minute", "Il retrouve ses produits habituels, ajuste les quantités et sait jusqu'à quand il peut modifier."],
  ["Production", "Savoir quoi produire, et pour qui", "Le total est prêt dès l'heure limite passée, puis réparti par client pour la préparation."],
  ["Livreur", "Partir avec la bonne tournée", "Les arrêts arrivent dans l'ordre, avec l'adresse et les consignes. Il marque chaque dépôt d'un geste."],
  ["Gérant", "Tout voir depuis un seul écran", "Produits, clients, livreurs, heure limite, suivi du jour et facturation par période."],
];

const IN_SCOPE = [
  "Prise de commande par vos clients",
  "Total à produire, produit par produit",
  "Préparation rangée par client",
  "Tournées et suivi des livraisons",
  "Facturation par période",
  "Notifications aux clients et à l'équipe",
];
const OUT_OF_SCOPE = ["Vente aux particuliers", "Paiement en ligne", "Stock de matières premières", "Paie des livreurs"];

/**
 * VITRINE-1 : site vitrine public, servi à l'accueil (/) de l'application.
 * Vitrine et démo vivent sur le même site : « Essayer la démo » ouvre /demo, « Se connecter » ouvre /login.
 * VITRINE-6 (demande de Théo du 22 décembre 2026) : l'accueil ne montre plus qu'un aperçu des tarifs, placé après la
 * démo et « Dans / Hors d'Annona » ; le configurateur complet est sur /tarifs (`VitrineTarifsPage`).
 */
export function VitrinePage() {
  return (
    <VitrineShell home>
      <VisitCounter page="home" />
      <VitrineHeroAndDay />

      <section id="avantages" className="wrap block">
        <h2>Ce que vous y gagnez</h2>
        <p className="intro">Moins de temps au téléphone, moins de pertes, des tournées plus courtes et des comptes au clair.</p>
        <div className="gains">
          {GAINS.map(([title, text]) => (
            <div className="gain" key={title}>
              <div className="mark" />
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="roles" className="wrap block">
        <h2>Chacun ouvre l&apos;écran dont il a besoin</h2>
        <div className="roles">
          {ROLES.map(([role, title, text]) => (
            <div key={role}>
              <span className="eyebrow">{role}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="wrap cta">
        <div className="cta-card">
          <div>
            <h2>Essayez avec une entreprise de démonstration</h2>
            <p>Passez une commande comme un client, puis ouvrez l&apos;espace production et la tournée du livreur.</p>
          </div>
          <Link className="btn btn-ink btn-lg" href="/demo">Ouvrir la démo</Link>
        </div>
      </section>

      <section className="wrap block">
        <div className="scope">
          <div className="yes">
            <h3>Dans Annona</h3>
            <ul>{IN_SCOPE.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
          <div className="no">
            <h3>Hors d&apos;Annona</h3>
            <ul>{OUT_OF_SCOPE.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        </div>
      </section>

      <VitrinePricingTeaser />

      <VitrineContact />
    </VitrineShell>
  );
}

/**
 * VITRINE-6 : barre du haut, contenu et pied de page, communs à l'accueil et à /tarifs. Sur l'accueil (`home`), la
 * barre fait défiler jusqu'aux rubriques ; ailleurs, elle ramène à la rubrique de l'accueil.
 */
export function VitrineShell({ home = false, children }: { home?: boolean; children: ReactNode }) {
  return (
    <div className="vitrine">
      <header className="top">
        <div className="wrap">
          <a className="brand" href={home ? "#haut" : "/"} aria-label={home ? "Annona, retour en haut" : "Annona, retour à l'accueil"}>
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <path d="M10 29a14 14 0 0 1 28 0z" fill="#FFD60A" />
              <rect x="4" y="32" width="40" height="4" rx="2" fill="#0D0D12" />
            </svg>
            Annona
          </a>
          <VitrineNav home={home} />
        </div>
      </header>

      <main>{children}</main>

      <footer>
        <div className="wrap">
          <span>Annona · commande et livraison entre professionnels · les écrans de cette page sont des exemples.</span>
          <nav aria-label="Informations légales">
            <Link href="/login">Se connecter</Link>
            <a href="/mentions-legales">Mentions légales</a>
            <a href="/confidentialite">Confidentialité</a>
            <a href="/cgu">Conditions d&apos;utilisation</a>
            <a href="/cgv">Conditions de vente</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

/** Carte « Nous contacter », en bas de l'accueil et de /tarifs (cible des liens « Nous contacter » des tarifs). */
export function VitrineContact() {
  return (
    <section id="contact" className="wrap contact">
      <div className="contact-card">
        <div>
          <h2>Nous contacter</h2>
          <p>
            Une question, un projet, une démonstration avec nous ? Nous répondons aux fournisseurs qui livrent des
            professionnels : boulangerie, glace, viande, boissons…
          </p>
        </div>
        {SUPPORT_EMAIL ? (
          <a className="btn btn-ink btn-lg" href={`mailto:${SUPPORT_EMAIL}`}>
            Écrire à {SUPPORT_EMAIL}
          </a>
        ) : (
          <p className="contact-soon">Notre adresse de contact arrive très bientôt. En attendant, essayez la démo.</p>
        )}
      </div>
    </section>
  );
}
