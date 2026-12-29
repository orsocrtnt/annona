"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { activeVitrineSection, VITRINE_SECTIONS, vitrineNavHref } from "./vitrine-sections";

/**
 * VITRINE-3 : barre du haut de la vitrine. La rubrique dans laquelle on se trouve (La journée, Avantages, Rôles,
 * Contact) est grisée, comme au survol, pour qu'on sache où l'on est. Rien n'est grisé sur l'accroche.
 * VITRINE-6 : hors de l'accueil (`home` faux, page /tarifs), les rubriques ramènent sur l'accueil (`/#…`) et « Tarifs »
 * est grisée comme page en cours.
 */
export function VitrineNav({ home = true }: { home?: boolean }) {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    if (!home) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const header = document.querySelector<HTMLElement>(".vitrine .top");
      const line = (header?.getBoundingClientRect().bottom ?? 0) + 24;
      const tops = VITRINE_SECTIONS.map(({ id }) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity);
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      setActive(activeVitrineSection(tops, line, atBottom));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [home]);

  return (
    <nav className="topnav" aria-label="Sections">
      {VITRINE_SECTIONS.map(({ id, label }) => (
        <a
          key={id}
          className="link"
          href={vitrineNavHref(id, home)}
          aria-current={home ? (active === id ? "location" : undefined) : id === "tarifs" ? "page" : undefined}
        >
          {label}
        </a>
      ))}
      <Link className="link" href="/login">Se connecter</Link>
      <Link className="btn btn-ink" href="/demo">Essayer la démo</Link>
    </nav>
  );
}
