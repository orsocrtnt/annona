import type { Metadata } from "next";
import { subscriptionVatWording } from "@/domains/billing/subscription-vat";
import { readPlanChoice } from "@/domains/company/plan";
import { VitrineTarifsPage } from "@/features/vitrine/vitrine-tarifs-page";

export const metadata: Metadata = {
  title: { absolute: "Tarifs — Annona" },
  description:
    `Composez votre offre Annona : un prix selon le nombre de clients livrés par jour, le socle toujours compris et les options utiles. Prix ${subscriptionVatWording().perMonth}.`,
};

/**
 * VITRINE-6 : page publique des tarifs. `?palier=…&options=…` (cartes de l'accueil) règle le configurateur au départ,
 * lu par `readPlanChoice` comme sur l'inscription.
 */
export default async function TarifsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const initial = readPlanChoice({ get: (name) => (typeof params[name] === "string" ? (params[name] as string) : null) });
  return <VitrineTarifsPage initial={initial} />;
}
