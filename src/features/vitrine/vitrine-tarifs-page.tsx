import type { PlanChoice } from "@/domains/company/plan";
import { VisitCounter } from "./visit-counter";
import { VitrineContact, VitrineShell } from "./vitrine-page";
import { VitrinePricing } from "./vitrine-pricing";

/**
 * VITRINE-6 (demande de Théo du 22 décembre 2026) : page /tarifs. Même barre et même pied de page que l'accueil,
 * le configurateur complet (STRIPE-1) puis la carte « Nous contacter ».
 */
export function VitrineTarifsPage({ initial = null }: { initial?: PlanChoice | null }) {
  return (
    <VitrineShell>
      <VisitCounter page="pricing" />
      <VitrinePricing initial={initial} />
      <VitrineContact />
    </VitrineShell>
  );
}
