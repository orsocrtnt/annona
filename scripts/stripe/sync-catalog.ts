/**
 * STRIPE-1 (étape 3) — crée ou complète le catalogue Stripe d'Annona (voir `catalog.ts`).
 *
 * - `npm run stripe:sync` : mode test, avec `STRIPE_SECRET_KEY` de `.env.local` (une clé réelle y est refusée).
 * - `npm run stripe:sync -- --live` : compte réel, à lancer à la main sur le Mac. La clé se colle dans le
 *   terminal sans s'afficher ; elle n'est ni lue dans l'environnement, ni acceptée en argument, ni écrite, ni
 *   journalisée. Le compte et la liste de ce qui sera créé sont montrés avant de demander confirmation.
 */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import Stripe from "stripe";
import { stripeKeyMode } from "../../src/lib/billing/stripe-config";
import { ANNONA_STRIPE_ACCOUNT, stripeKeyAccount, syncCatalog } from "./catalog";

class Stop extends Error {}

async function ask(question: string, hidden = false): Promise<string> {
  // Saisie cachée : ce que le terminal renverrait à l'écran est jeté, la question est donc écrite à part.
  if (hidden) process.stdout.write(question);
  const output = hidden ? new Writable({ write: (_chunk, _encoding, done) => done() }) : process.stdout;
  const prompt = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  prompt.on("SIGINT", () => process.exit(130));
  try {
    // Une question vide ferait effacer la ligne déjà écrite : la question visible passe par `question`.
    return (await prompt.question(hidden ? "" : question)).trim();
  } finally {
    prompt.close();
    if (hidden) process.stdout.write("\n");
  }
}

const client = (key: string) => new Stripe(key, { appInfo: { name: "Annona catalogue" } });

async function syncTest() {
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (stripeKeyMode(key) !== "test") throw new Stop("STRIPE_SECRET_KEY absente ou pas une clé de test : rien n'est fait. Compte réel : npm run stripe:sync -- --live");
  await syncCatalog(client(key), { print: console.log, confirm: async () => true });
}

async function syncLive() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Stop("Le passage en réel se lance à la main, dans un terminal.");
  const key = await ask("Collez la clé secrète du compte réel (elle ne s'affiche pas), puis Entrée : ", true);
  if (stripeKeyMode(key) !== "live") throw new Stop("Ce n'est pas une clé du compte réel : rien n'est fait.");
  const stripe = client(key);
  // Une clé limitée ne peut pas toujours lire le compte : l'identifiant contenu dans la clé prend le relais.
  const account = await stripe.accounts.retrieveCurrent().catch((error: unknown) => {
    if (error instanceof Stripe.errors.StripePermissionError) return null;
    throw error;
  });
  const accountId = account?.id ?? stripeKeyAccount(key);
  if (accountId !== ANNONA_STRIPE_ACCOUNT) throw new Stop("Cette clé n'est pas celle du compte Stripe d'Annona : rien n'est fait.");
  const name = account?.settings?.dashboard?.display_name || account?.business_profile?.name || "Annona";
  console.log(`\nCompte Stripe RÉEL : ${name} (${accountId})`);
  if (account && !account.charges_enabled) console.log("Attention : ce compte ne peut pas encore encaisser (activation à terminer chez Stripe).");
  console.log("C'est bien le compte d'Annona, pas celui de TutelLiv.\n\nCe qui va être fait :");
  await syncCatalog(stripe, {
    print: console.log,
    confirm: async (actions) => (await ask(`\nFaire ces ${actions.length} actions sur le compte « ${name} » ? Tapez oui : `)).toLowerCase() === "oui",
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--live")) throw new Stop("Seule l'option --live existe. Ne mettez jamais une clé dans la commande : si vous venez de le faire, renouvelez-la chez Stripe.");
  await (args.includes("--live") ? syncLive() : syncTest());
}

main().catch((error: unknown) => {
  // Une erreur Stripe peut citer la clé : seuls son type et son code sortent.
  if (error instanceof Stop) console.error(error.message);
  else if (error instanceof Stripe.errors.StripeError) console.error("Échec chez Stripe :", error.type, error.code ?? "", error.statusCode ?? "", error.requestId ?? "", "\nCe qui a été marqué « fait » le reste ; relancer reprend où ça s'est arrêté.");
  else console.error("Échec de la synchronisation du catalogue Stripe :", error instanceof Error ? error.name : "erreur inconnue");
  process.exit(1);
});
