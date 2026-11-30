import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { fr } from "@/lib/i18n/fr";

/**
 * AUDIT-MVP (I3) : heure limite passée mais verrouillage de la journée en échec. Sans cette alerte, la
 * production, les commandes et les tournées s'affichaient vides ou incomplètes sans aucun signal.
 */
export function DayLockFailedAlert({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Alert variant="destructive" data-testid="day-lock-failed">
      <AlertTriangle className="h-4 w-4" aria-hidden />
      <AlertTitle>{fr.lock.failedTitle}</AlertTitle>
      <AlertDescription>{fr.lock.failed}</AlertDescription>
    </Alert>
  );
}
