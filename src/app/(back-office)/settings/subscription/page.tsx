import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { SubscriptionContent } from "@/features/plan/subscription-content";

/** STRIPE-1 (PLA-05) : abonnement du fournisseur (palier, options, paiement en ligne). */
export default function SubscriptionPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SubscriptionContent />
    </Suspense>
  );
}
