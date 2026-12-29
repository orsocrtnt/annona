import Link from "next/link";
import { subscriptionVatWording } from "@/domains/billing/subscription-vat";
import {
  PLAN_MAX_ONLINE_CLIENTS_PER_DAY,
  PLAN_PRICES,
  PLAN_TIER_INFO,
  PLAN_TIERS,
  planChoiceToSearch,
} from "@/domains/company/plan";

/**
 * VITRINE-6 (demande de Théo du 22 décembre 2026) : aperçu des tarifs sur l'accueil. Trois paliers avec leur prix de
 * départ (le socle), puis « Composer mon offre » vers /tarifs, où se trouve le configurateur complet (STRIPE-1).
 * Chaque palier ouvre /tarifs déjà réglé sur lui. Prix lus dans `src/domains/company/plan.ts`, jamais écrits ici.
 */
export function VitrinePricingTeaser() {
  return (
    <section id="tarifs" className="wrap block" aria-labelledby="tarifs-titre">
      <div className="teaser">
        <div className="teaser-head">
          <h2 id="tarifs-titre">Tarifs</h2>
          <p className="intro">
            Un prix selon le nombre de clients livrés chaque jour, avec articles et utilisateurs illimités. Le socle est
            toujours compris, les options s&apos;ajoutent à la carte.
          </p>
        </div>
        <ul className="teaser-tiers">
          {PLAN_TIERS.map((tier) => (
            <li key={tier}>
              <Link className="teaser-tier" href={`/tarifs?${planChoiceToSearch({ tier, options: [] })}`}>
                <span className="teaser-name">{PLAN_TIER_INFO[tier].label}</span>
                <span className="teaser-count">Jusqu&apos;à {PLAN_TIER_INFO[tier].maxClientsPerDay} clients par jour</span>
                <span className="teaser-price">
                  dès <strong>{PLAN_PRICES.base[tier]} €</strong> {subscriptionVatWording().perMonthShort}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="teaser-foot">
          <Link className="btn btn-ink btn-lg" href="/tarifs">Composer mon offre</Link>
          <p>
            Mise en service offerte avec un engagement d&apos;un an. Plus de {PLAN_MAX_ONLINE_CLIENTS_PER_DAY} clients par
            jour : <a href="#contact">nous contacter</a>.
          </p>
        </div>
      </div>
    </section>
  );
}
