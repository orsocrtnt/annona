"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  PLAN_BASE_FEATURES,
  PLAN_BEYOND_PRICE_PER_CLIENT,
  PLAN_MAX_ONLINE_CLIENTS_PER_DAY,
  PLAN_ONBOARDING_FEE,
  PLAN_OPTION_INFO,
  PLAN_OPTION_KEYS,
  PLAN_PRICES,
  PLAN_TIER_INFO,
  PLAN_TIERS,
  PURCHASABLE_OPTION_KEYS,
  planChoiceToSearch,
  planMonthlyTotal,
  type PlanChoice,
  type PlanOptionKey,
  type PlanTier,
} from "@/domains/company/plan";
import { subscriptionVatWording } from "@/domains/billing/subscription-vat";
import { TRIAL_DAYS } from "@/domains/company/trial";
import { storePlanChoice } from "@/features/plan/plan-choice-storage";

const euros = (value: number) => `${value} €`;
const vat = subscriptionVatWording();

/**
 * STRIPE-1 (étape 2) : tarifs publics de la vitrine. Palier selon le nombre de clients livrés par jour, socle
 * toujours compris, un interrupteur par option et un total mensuel mis à jour en direct. Prix lus dans
 * `src/domains/company/plan.ts` ; seuls les prix de vente sont affichés (données internes de la grille exclues).
 * VITRINE-6 : servi seul sur /tarifs (titre de la page) ; `initial` reprend le palier choisi sur l'accueil (`?palier=…`).
 */
export function VitrinePricing({ initial = null }: { initial?: PlanChoice | null }) {
  const [tier, setTier] = useState<PlanTier>(initial?.tier ?? "start");
  const [chosen, setChosen] = useState<PlanOptionKey[]>(initial?.options ?? []);
  const total = useMemo(() => planMonthlyTotal(tier, chosen), [tier, chosen]);
  const allChosen = PURCHASABLE_OPTION_KEYS.every((key) => chosen.includes(key));
  const search = planChoiceToSearch({ tier, options: chosen });
  const toggle = (key: PlanOptionKey) =>
    setChosen((list) => (list.includes(key) ? list.filter((value) => value !== key) : [...list, key]));

  return (
    <section id="tarifs" className="wrap pricing pricing-page" aria-labelledby="tarifs-titre">
      <Link className="pricing-back" href="/#tarifs">← Retour à l&apos;accueil</Link>
      <h1 id="tarifs-titre">Composez votre offre</h1>
      <p className="intro">
        Un prix selon le nombre de clients livrés chaque jour, avec articles et utilisateurs illimités. Le socle est toujours
        compris ; ajoutez seulement les options utiles. <strong>Prix {vat.perMonth}.</strong> {vat.note}.
      </p>

      <div className="tiers" role="radiogroup" aria-label="Clients livrés par jour">
        {PLAN_TIERS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={tier === value}
            className="tier"
            onClick={() => setTier(value)}
          >
            <span className="tier-count">Jusqu&apos;à {PLAN_TIER_INFO[value].maxClientsPerDay} clients par jour</span>
            <span className="tier-name">{PLAN_TIER_INFO[value].label}</span>
          </button>
        ))}
        <a className="tier tier-more" href="#contact">
          <span className="tier-count">Plus de {PLAN_MAX_ONLINE_CLIENTS_PER_DAY} clients par jour ?</span>
          <span className="tier-name">Nous contacter</span>
        </a>
      </div>

      <div className="pricing-grid">
        <ul className="pieces" aria-label="Socle et options">
          <li className="piece piece-base">
            <div className="piece-text">
              <h3>Socle</h3>
              <p>Toujours compris</p>
              <details>
                <summary>Ce qu&apos;il contient</summary>
                <ul>{PLAN_BASE_FEATURES.map((feature) => <li key={feature}>{feature}</li>)}</ul>
              </details>
            </div>
            <span className="price">{euros(PLAN_PRICES.base[tier])}</span>
          </li>
          {PLAN_OPTION_KEYS.map((key) => {
            const info = PLAN_OPTION_INFO[key];
            const on = chosen.includes(key);
            return (
              <li key={key} className="piece" data-soon={info.available ? undefined : "true"}>
                <div className="piece-text">
                  <h3>
                    {info.label}
                    {!info.available ? <span className="soon">Bientôt disponible</span> : null}
                  </h3>
                  <p>{info.description}</p>
                </div>
                <span className="price">{info.available ? `+ ${euros(PLAN_PRICES[key][tier])}` : euros(PLAN_PRICES[key][tier])}</span>
                <button
                  type="button"
                  role="switch"
                  className="toggle"
                  aria-checked={on}
                  aria-label={info.label}
                  disabled={!info.available}
                  onClick={() => toggle(key)}
                >
                  <span />
                </button>
              </li>
            );
          })}
        </ul>

        <aside className="summary" aria-live="polite">
          <span className="eyebrow">Palier {PLAN_TIER_INFO[tier].label}</span>
          <p className="total">
            <span className="amount">{euros(total)}</span>
            <span className="per">{vat.perMonthShort}</span>
          </p>
          <p className="summary-line">
            Socle{chosen.length > 0 ? ` + ${chosen.length} option${chosen.length > 1 ? "s" : ""}` : " seul"}
          </p>
          <div className="summary-actions">
            <Link className="btn btn-ink btn-lg" href={`/inscription?${search}`} onClick={() => storePlanChoice({ tier, options: chosen })}>
              Démarrer
            </Link>
            <button
              type="button"
              className="btn btn-mist"
              aria-pressed={allChosen}
              onClick={() => setChosen(allChosen ? [] : [...PURCHASABLE_OPTION_KEYS])}
            >
              {allChosen ? "Retirer les options" : "Tout compris"}
            </button>
          </div>
          <p className="summary-note">{TRIAL_DAYS} jours d&apos;essai avec toutes les options, sans carte bancaire.</p>
          <p className="summary-note">
            Mise en service (import du catalogue et des clients, formation) : {PLAN_ONBOARDING_FEE.min} à {PLAN_ONBOARDING_FEE.max} €,
            offerte avec un engagement d&apos;un an.
          </p>
          <p className="summary-note">
            Plus de {PLAN_MAX_ONLINE_CLIENTS_PER_DAY} clients livrés par jour : + {PLAN_BEYOND_PRICE_PER_CLIENT} € par client en plus, ou sur
            devis. <a href="#contact">Nous contacter</a>
          </p>
        </aside>
      </div>
    </section>
  );
}
