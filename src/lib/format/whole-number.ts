/** Nombre entier saisi, entre 1 et `max`, ou `null` tant que la saisie n'est pas utilisable (champ vidé, 0). */
export function parseWholeNumber(text: string, max: number): number | null {
  const count = Math.floor(Number(text));
  return count >= 1 ? Math.min(max, count) : null;
}
