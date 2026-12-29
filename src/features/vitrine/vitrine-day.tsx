"use client";

import Link from "next/link";
import { useState } from "react";
import {
  VITRINE_SKY,
  VITRINE_STARS,
  VITRINE_STEPS,
  VITRINE_TRADES,
  VITRINE_TRADE_KEYS,
  clampStep,
  formatQuantity,
  initialQuantities,
  nextStep,
  orderLines,
  othersOrder,
  stepQuantity,
  type VitrineTradeKey,
} from "./vitrine-data";

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path d="M3 7.2l2.6 2.6L11 4.4" fill="none" stroke="#0D0D12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** VITRINE-1 : accroche (choix du métier) et journée interactive du site vitrine. */
export function VitrineHeroAndDay() {
  const [trade, setTrade] = useState<VitrineTradeKey>("boulangerie");
  const [step, setStep] = useState(0);
  const [quantities, setQuantities] = useState(() => initialQuantities("boulangerie"));
  const [ready, setReady] = useState<Record<number, boolean>>({});

  const T = VITRINE_TRADES[trade];
  const s = VITRINE_STEPS[step]!;
  const frac = step / (VITRINE_STEPS.length - 1);
  const lines = orderLines(trade, quantities);

  function chooseTrade(key: VitrineTradeKey) {
    setTrade(key);
    setQuantities(initialQuantities(key));
    setReady({});
  }
  const go = (i: number) => setStep(clampStep(i));

  let who: string;
  let phoneLabel: string;
  let screen: React.ReactNode;
  if (step === 0) {
    who = T.client;
    phoneLabel = "Pour demain";
    screen = (
      <>
        {T.products.map((p, i) => (
          <div className="row" key={p.n}>
            <span className="name">{p.n}<span className="sub">{p.u}</span></span>
            <span className="qty">
              <button type="button" aria-label={`Retirer ${p.n}`} onClick={() => setQuantities((q) => stepQuantity(q, trade, i, -1))}>−</button>
              <output>{quantities[i]}</output>
              <button type="button" aria-label={`Ajouter ${p.n}`} onClick={() => setQuantities((q) => stepQuantity(q, trade, i, 1))}>+</button>
            </span>
          </div>
        ))}
        <p className="note">Modifiable jusqu&apos;à 17:00.</p>
      </>
    );
  } else if (step === 1) {
    who = T.client;
    phoneLabel = "Pour demain";
    screen = (
      <>
        <div className="banner">Commande validée, {lines.length} {lines.length > 1 ? "lignes" : "ligne"}</div>
        {lines.length ? (
          lines.map((l) => (
            <div className="row" key={l.p.n}>
              <span className="name">{l.p.n}</span>
              <span className="num">{formatQuantity(l.q)} <small>{l.p.u}</small></span>
            </div>
          ))
        ) : (
          <p className="note">Aucun produit commandé. Revenez à 15:30 pour en ajouter.</p>
        )}
        <p className="note">Livraison prévue demain matin.</p>
      </>
    );
  } else if (step === 2) {
    who = "Production";
    phoneLabel = "À produire pour mercredi";
    screen = (
      <>
        {T.products.map((p, i) => (
          <div className="row" key={p.n}>
            <span className="name">{p.n}<span className="sub">dont <span className="mine">{formatQuantity(quantities[i] ?? 0)}</span> pour {T.client}</span></span>
            <span className="num">{formatQuantity(p.base + (quantities[i] ?? 0))} <small>{p.u}</small></span>
          </div>
        ))}
        <p className="note">Total de toutes les commandes reçues avant 17:00.</p>
      </>
    );
  } else if (step === 3) {
    who = "Préparation";
    phoneLabel = "Par client";
    const clients = [{ name: T.client, items: lines }, ...T.others.map((name, k) => ({ name, items: othersOrder(trade, k) }))];
    const done = clients.filter((_, k) => ready[k]).length;
    screen = (
      <>
        <div className="banner">{done} sur {clients.length} caisses prêtes</div>
        {clients.map((c, k) => {
          const sum = c.items.length
            ? c.items.slice(0, 2).map((x) => `${x.q} ${x.p.n.split(",")[0]!.toLowerCase()}`).join(", ") + (c.items.length > 2 ? "…" : "")
            : "rien à préparer";
          return (
            <div className="row" key={c.name}>
              <span className="name">{c.name}<span className="sub">{sum}</span></span>
              <button
                type="button"
                className="check"
                role="checkbox"
                aria-checked={ready[k] ? "true" : "false"}
                aria-label={`Caisse de ${c.name} prête`}
                onClick={() => setReady((r) => ({ ...r, [k]: !r[k] }))}
              >
                <CheckIcon />
              </button>
            </div>
          );
        })}
      </>
    );
  } else if (step === 4) {
    who = "Tournée 1";
    phoneLabel = "Départ 05:30";
    const stops: Array<[string, string]> = [[T.client, "05:48"], [T.others[0], "06:02"], [T.others[1], "06:17"], [T.others[2], "06:31"]];
    screen = (
      <>
        {stops.map(([name, time], k) => (
          <div className="row" key={name}>
            <span className="name">{k + 1}. {name}</span>
            <span className="num">{time}</span>
          </div>
        ))}
        <p className="note">Ordre des arrêts calculé pour raccourcir le trajet.</p>
      </>
    );
  } else {
    who = "Livraisons du jour";
    phoneLabel = "Mercredi";
    const done: Array<[string, string]> = [[T.client, "05:51"], [T.others[0], "06:04"], [T.others[1], "06:15"], [T.others[2], "06:33"]];
    screen = (
      <>
        <div className="banner">4 sur 4 livrées, tournée terminée</div>
        {done.map(([name, time]) => (
          <div className="row" key={name}>
            <span className="name">{name}<span className="sub">Livrée à {time}</span></span>
            <span className="done-mark"><CheckIcon /></span>
          </div>
        ))}
        <p className="note">{T.client} a été prévenu à {done[0]![1]}.</p>
      </>
    );
  }

  return (
    <>
      <section id="haut" className="wrap hero">
        <div>
          <p className="eyebrow">Commande et livraison entre professionnels</p>
          <h1>Commandé la veille. Livré à l&apos;aube.</h1>
          <p className="lead">
            Vos clients professionnels commandent sur leur téléphone. Vous produisez la quantité exacte, et vos livreurs partent avec une tournée déjà calculée.
          </p>
          <div className="actions">
            <Link className="btn btn-sun btn-lg" href="/demo">Essayer la démo</Link>
            <a className="btn btn-mist btn-lg" href="#journee">Voir une journée</a>
          </div>
          <div className="trades" role="group" aria-label="Votre métier">
            <span className="trades-label">Vous livrez</span>
            {VITRINE_TRADE_KEYS.map((key) => (
              <button key={key} type="button" className="chip" aria-pressed={trade === key} onClick={() => chooseTrade(key)}>
                {VITRINE_TRADES[key].label}
              </button>
            ))}
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="disc" />
          <div className="bar" />
          <div className="legend"><span>17:00 commandes closes</span><span>07:00 livré</span></div>
        </div>
      </section>

      <section id="journee" className="wrap">
        <div className="section-head">
          <h2>Une journée avec Annona</h2>
          <p className="hint">Faites glisser le soleil ou choisissez un moment.</p>
        </div>

        <div className="sky">
          {VITRINE_SKY.layers.map((background, i) => (
            <div key={background} className={i === step ? "layer on" : "layer"} style={{ background }} />
          ))}
          <div className="stars" aria-hidden="true" style={{ opacity: VITRINE_SKY.stars[step] }}>
            {VITRINE_STARS.map((star) => (
              <i key={`${star.left}-${star.top}`} style={{ left: star.left, top: star.top, ...(star.small ? { width: 2, height: 2 } : {}) }} />
            ))}
          </div>
          <div
            className="orb"
            aria-hidden="true"
            style={{
              left: `calc(56px + (100% - 112px) * ${frac})`,
              top: VITRINE_SKY.sunTop[step],
              backgroundColor: VITRINE_SKY.sunColor[step],
              boxShadow: VITRINE_SKY.sunGlow[step],
            }}
          />
          <div className="ground" aria-hidden="true" />
          <div className="progress" aria-hidden="true" style={{ width: `${frac * 100}%` }} />
          <input
            type="range"
            min={0}
            max={VITRINE_STEPS.length - 1}
            step={1}
            value={step}
            aria-label="Moment de la journée"
            aria-valuetext={`${s.t}, ${s.label}`}
            onChange={(e) => go(Number(e.target.value))}
          />
        </div>

        <div className="steps" role="group" aria-label="Moments de la journée">
          {VITRINE_STEPS.map((item, i) => (
            <button key={item.label} type="button" className="step" aria-pressed={i === step} onClick={() => go(i)}>
              <span className="t">{item.t}</span>
              <span className="l">{item.label}</span>
            </button>
          ))}
        </div>

        <div className="stage">
          <div className="stage-text" aria-live="polite">
            <div className="when"><span className="clock">{s.t}</span><span className="dayname">{s.day}</span></div>
            <span className="role">{s.role}</span>
            <h3>{s.title}</h3>
            <p className="desc">{s.desc}</p>
            {s.tryText ? <p className="try">{s.tryText}</p> : null}
            <div className="nav">
              <button type="button" className="btn btn-mist" aria-label="Étape précédente" disabled={step === 0} onClick={() => go(step - 1)}>←</button>
              <button type="button" className="btn btn-ink" onClick={() => go(nextStep(step))}>
                {step === VITRINE_STEPS.length - 1 ? "Recommencer ↺" : "Étape suivante →"}
              </button>
            </div>
          </div>
          <div className="phone">
            <div className="phone-top"><b>{who}</b><span>{phoneLabel}</span></div>
            {/* key : l'écran rejoue son apparition à chaque changement, comme la maquette. */}
            <div className="screen" key={`${trade}-${step}`}>{screen}</div>
          </div>
        </div>
      </section>
    </>
  );
}
