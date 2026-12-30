/**
 * AUTH-GOOGLE : l'e-mail « Confirmez votre adresse » mène à `/reset-password#token_hash=…&type=signup`
 * (modèle collé dans Supabase, même page que l'invitation). Une inscription a déjà son mot de passe : le
 * lien part vers `/auth/callback`, qui vérifie le jeton, active l'administrateur et ouvre son espace.
 * Renvoie `null` pour tout autre lien.
 */
export function signupConfirmationPath(fragment: URLSearchParams): string | null {
  const tokenHash = fragment.get("token_hash");
  if (fragment.get("type") !== "signup" || !tokenHash) return null;
  return `/auth/callback?${new URLSearchParams({ intent: "confirm", type: "signup", token_hash: tokenHash })}`;
}
