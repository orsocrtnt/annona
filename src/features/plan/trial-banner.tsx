"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatTrialDay, trialNoticeFor, trialState } from "@/domains/company/trial";
import { fr } from "@/lib/i18n/fr";
import { miniAdminModules } from "@/lib/permissions/mini-admin";
import { trialEndedMessage } from "@/lib/permissions/trial-access";
import { useAuthStore } from "@/stores/auth.store";

const SUBSCRIPTION_PATH = "/settings/subscription";

/**
 * STRIPE-1 (PLA-05) : fin d'essai annoncée dans l'application. Le gérant est prévenu les 7 derniers jours ;
 * une fois l'essai terminé, chacun lit pourquoi rien ne s'enregistre (le client du fournisseur, sans parler
 * d'abonnement). Le refus lui-même vient du serveur (`trial-access.ts`).
 */
export function TrialBanner({ className }: { className?: string }) {
  const user = useAuthStore((state) => state.user);
  const pathname = usePathname();
  const trial = trialState(user?.company);
  // L'écran Abonnement dit déjà tout.
  if (!user || !trial || pathname.startsWith(SUBSCRIPTION_PATH)) return null;
  const role = user.role.systemRole;
  const manager = role === "ADMIN" && miniAdminModules(user) === null;
  if (!trial.ended && !(manager && trialNoticeFor(trial.daysLeft))) return null;

  return (
    <Alert variant={trial.ended ? "destructive" : "warning"} className={className} data-testid="trial-banner">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {trial.ended
            ? trialEndedMessage(role === "ADMIN" && !manager ? "STAFF" : role)
            : fr.plan.trialEnding(trial.daysLeft, formatTrialDay(trial.lastDay))}
        </span>
        {manager ? (
          <Button asChild size="sm" variant="outline">
            <Link href={SUBSCRIPTION_PATH}>{fr.plan.chooseOffer}</Link>
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
