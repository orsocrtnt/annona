"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { readOnlyState } from "@/domains/company/read-only";
import { formatTrialDay, trialNoticeFor, trialState } from "@/domains/company/trial";
import { fr } from "@/lib/i18n/fr";
import { miniAdminModules } from "@/lib/permissions/mini-admin";
import { CLIENT_READ_ONLY_MESSAGE, readOnlyMessage } from "@/lib/permissions/trial-access";
import { useAuthStore } from "@/stores/auth.store";

const SUBSCRIPTION_PATH = "/settings/subscription";

/**
 * STRIPE-1 (PLA-05) : fin d'essai annoncée dans l'application. Le gérant est prévenu les 7 derniers jours ;
 * une fois l'essai ou l'abonnement terminé, chacun lit pourquoi rien ne s'enregistre (le client du fournisseur, sans parler
 * d'abonnement). Le refus lui-même vient du serveur (`trial-access.ts`).
 */
export function TrialBanner({ className }: { className?: string }) {
  const user = useAuthStore((state) => state.user);
  const pathname = usePathname();
  const trial = trialState(user?.company);
  const readOnly = readOnlyState(user?.company);
  // SESSION-1 : le client ne reçoit que « fermé ou non », jamais l'état de l'abonnement de son fournisseur.
  const closedForClient = user?.company?.ordersClosed === true;
  // L'écran Abonnement dit déjà tout.
  if (!user || (!trial && !readOnly && !closedForClient) || pathname.startsWith(SUBSCRIPTION_PATH)) return null;
  const role = user.role.systemRole;
  const manager = role === "ADMIN" && miniAdminModules(user) === null;
  const ending = trial && !readOnly && manager && trialNoticeFor(trial.daysLeft) ? trial : null;
  if (!readOnly && !ending && !closedForClient) return null;

  return (
    <Alert variant={readOnly || closedForClient ? "destructive" : "warning"} className={className} data-testid="trial-banner">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {closedForClient ? CLIENT_READ_ONLY_MESSAGE : null}
          {readOnly ? readOnlyMessage(role === "ADMIN" && !manager ? "STAFF" : role, readOnly.reason) : null}
          {ending ? fr.plan.trialEnding(ending.daysLeft, formatTrialDay(ending.lastDay)) : null}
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
