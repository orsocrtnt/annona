"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PLAN_OPTION_INFO, type PlanOptionKey } from "@/domains/company/plan";
import { useCanOpenPage } from "@/hooks/use-can-open-page";
import { fr } from "@/lib/i18n/fr";
import { cn } from "@/lib/utils";

const t = fr.plan;
export const SUBSCRIPTION_PATH = "/settings/subscription";

/**
 * STRIPE-1 : une fonction non incluse ne disparaît pas. Elle s'affiche grisée avec « Option non incluse »
 * et un lien vers l'abonnement (le gérant) ; les autres comptes sont invités à en parler au gérant.
 */
export function OptionLocked({ option, compact = false, className }: { option: PlanOptionKey; compact?: boolean; className?: string }) {
  const canSubscribe = useCanOpenPage(SUBSCRIPTION_PATH);
  const info = PLAN_OPTION_INFO[option];
  return (
    <section
      aria-label={`${t.notIncluded} : ${info.label}`}
      data-testid="option-locked"
      data-option={option}
      className={cn(
        "rounded-xl border border-dashed bg-muted/40 text-muted-foreground",
        compact ? "flex flex-wrap items-center gap-3 p-4" : "mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-12 text-center",
        className
      )}
    >
      <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-background">
        <Lock className="h-5 w-5" aria-hidden />
      </span>
      <div className={cn("space-y-1", compact && "min-w-0 flex-1")}>
        <p className="text-xs font-semibold uppercase tracking-wide">{t.notIncluded}</p>
        <h2 className="text-base font-semibold text-foreground/70">{info.label}</h2>
        <p className="text-sm">{info.description}</p>
        {!canSubscribe ? <p className="text-sm">{t.notIncludedHint}</p> : null}
      </div>
      {canSubscribe ? (
        <Button asChild variant="outline" size="sm">
          <Link href={SUBSCRIPTION_PATH}>{t.seeSubscription}</Link>
        </Button>
      ) : null}
    </section>
  );
}
