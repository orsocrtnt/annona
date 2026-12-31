export const MAX_PACKAGES = 50;

/** BOU-04 : nombre de colis saisi, ou `null` tant que la saisie n'est pas un nombre utilisable (champ vidé, 0). */
export function parsePackageCount(text: string): number | null {
  const count = Number(text.replace(/\D/g, ""));
  return count >= 1 ? Math.min(MAX_PACKAGES, count) : null;
}
