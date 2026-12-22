/** VITRINE-3 : rubriques de la barre du haut de la vitrine, dans l'ordre de la page. */
export const VITRINE_SECTIONS = [
  { id: "journee", label: "La journée" },
  { id: "avantages", label: "Avantages" },
  { id: "roles", label: "Rôles" },
  { id: "tarifs", label: "Tarifs" },
  { id: "contact", label: "Contact" },
] as const;

/**
 * Rubrique en cours : la dernière dont le haut est passé sous la barre du haut (`line`, en px depuis le haut de la
 * fenêtre). Tout en bas de la page, la dernière rubrique, même courte. Sur l'accroche : aucune.
 */
export function activeVitrineSection(tops: number[], line: number, atBottom: boolean): string | null {
  if (atBottom && tops.length) return VITRINE_SECTIONS[tops.length - 1]?.id ?? null;
  let current: string | null = null;
  tops.forEach((top, i) => {
    if (top <= line) current = VITRINE_SECTIONS[i]?.id ?? current;
  });
  return current;
}

/**
 * VITRINE-6 : lien d'une rubrique de la barre. Sur l'accueil, l'ancre ; sur /tarifs, « Tarifs » est la page elle-même,
 * « Contact » reste sur la page (elle a sa carte de contact) et les autres rubriques ramènent sur l'accueil.
 */
export function vitrineNavHref(id: (typeof VITRINE_SECTIONS)[number]["id"], home: boolean): string {
  if (home) return `#${id}`;
  if (id === "tarifs") return "/tarifs";
  if (id === "contact") return "#contact";
  return `/#${id}`;
}
