/** Header internal middleware → RSC. Jamais exposé au client de façon fiable (écrasé par le middleware). */
export const ANNONA_AUTH_ID_HEADER = "x-annona-auth-id";

/** STRIPE-1 : « MÉTHODE /adresse » de la requête, pour la lecture seule d'un essai terminé. Écrasé par le middleware lui aussi. */
export const ANNONA_REQUEST_HEADER = "x-annona-request";
