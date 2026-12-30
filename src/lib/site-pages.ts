/** VITRINE-ADMIN : pages publiques dont les vues sont comptées (accueil et tarifs). */
export const SITE_PAGES = ["home", "pricing"] as const;
export type SitePage = (typeof SITE_PAGES)[number];
