"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Clock, CreditCard, Download, Lock } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  PLAN_BASE_FEATURES,
  PLAN_ONBOARDING_FEE,
  PLAN_OPTION_INFO,
  PLAN_OPTION_KEYS,
  PLAN_PRICES,
  PLAN_TIER_INFO,
  PLAN_TIERS,
  PURCHASABLE_OPTION_KEYS,
  planMonthlyTotal,
  type BillingLabel,
  type CompanyPlanView,
  type PlanOptionKey,
  type PlanTier,
} from "@/domains/company/plan";
import { subscriptionVatWording } from "@/domains/billing/subscription-vat";
import { formatCalendarDate, zonedTodayDate } from "@/lib/time/paris";
import { dataKeptUntil, type ReadOnlyState } from "@/domains/company/read-only";
import { formatTrialDay, type TrialState } from "@/domains/company/trial";
import { TERMS, TERMS_REQUIRED_MESSAGE } from "@/domains/legal/terms";
import { TermsCheckbox } from "@/features/legal/terms-checkbox";
import { clearStoredPlanChoice, readStoredPlanChoice } from "@/features/plan/plan-choice-storage";
import { fr } from "@/lib/i18n/fr";

const t = fr.plan;
const euros = (value: number) => `${value} €`;

const vat = subscriptionVatWording();

/** `onlinePayment` : portail et changement d'offre ; `checkoutOpen` : nouveaux abonnements. */
type PlanResponse = CompanyPlanView & { onlinePayment: boolean; checkoutOpen: boolean; trial: TrialState | null; readOnly: ReadOnlyState | null };

const SOURCE_TEXT: Record<BillingLabel, string> = {
  default: t.sourceDefault,
  manual: t.sourceManual,
  ended: t.sourceStripeEnded,
  none: t.sourceNone,
  test: t.sourceTest,
  stripe: t.sourceStripe,
};
const frenchDay = (iso: string) => new Date(iso).toLocaleDateString("fr-FR");

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Erreur serveur");
  return json.data as T;
}

/** Copie des données : reçue en entier avant d'être enregistrée, une coupure ne laisse donc pas un fichier incomplet. */
async function downloadCompanyData(): Promise<void> {
  const res = await fetch("/api/company/export", { cache: "no-store" });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Erreur serveur");
  const file = await res.blob().catch(() => {
    throw new Error("Le téléchargement a été interrompu. Réessayez.");
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "annona-donnees.json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** STRIPE-1 (PLA-05) : l'offre du fournisseur, et le paiement ou la gestion de l'abonnement Stripe. */
export function SubscriptionContent() {
  const params = useSearchParams();
  const plan = useQuery({ queryKey: ["company", "plan"], queryFn: () => call<PlanResponse>("/api/company/plan") });
  const [tier, setTier] = useState<PlanTier>("start");
  const [chosen, setChosen] = useState<PlanOptionKey[]>([...PURCHASABLE_OPTION_KEYS]);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [termsError, setTermsError] = useState<string>();

  // Choix fait sur la vitrine avant l'inscription (gardé dans ce navigateur), sinon l'offre actuelle.
  useEffect(() => {
    if (!plan.data) return;
    const stored = plan.data.hasSubscription ? null : readStoredPlanChoice();
    if (stored) {
      setTier(stored.tier);
      setChosen(stored.options);
    } else if (plan.data.source !== "default") {
      setTier(plan.data.tier);
      setChosen(PURCHASABLE_OPTION_KEYS.filter((key) => plan.data!.options[key]));
    }
  }, [plan.data]);

  useEffect(() => {
    const result = params.get("paiement");
    if (result === "ok") {
      clearStoredPlanChoice();
      toast.success("Merci : votre offre se met à jour dans un instant.");
    }
    if (result === "annule") toast("Paiement annulé : rien n'a été prélevé.");
  }, [params]);

  const checkout = useMutation({
    mutationFn: () =>
      call<{ url: string }>("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier, options: chosen, acceptTerms: acceptedTerms }),
      }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error: Error) => toast.error(error.message),
  });
  const update = useMutation({
    mutationFn: () =>
      call<{ changed: boolean }>("/api/billing/subscription", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier, options: chosen }),
      }),
    onSuccess: ({ changed }) => {
      toast.success(changed ? "Abonnement modifié : vos options se mettent à jour dans un instant." : "Rien à changer.");
      window.setTimeout(() => void plan.refetch(), 3000);
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const portal = useMutation({
    mutationFn: () => call<{ url: string }>("/api/billing/portal", { method: "POST" }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error: Error) => toast.error(error.message),
  });
  const download = useMutation({
    mutationFn: downloadCompanyData,
    onSuccess: () => toast.success(t.dataDownloaded),
    onError: (error: Error) => toast.error(error.message),
  });
  const total = useMemo(() => planMonthlyTotal(tier, chosen), [tier, chosen]);

  if (!plan.data) return <PageSkeleton />;
  const current = plan.data;
  const trial = current.trial;
  const readOnly = current.readOnly;
  const keptUntil = dataKeptUntil(readOnly);
  const sourceText = trial && !trial.ended ? t.trialRunning(trial.daysLeft, formatTrialDay(trial.lastDay)) : SOURCE_TEXT[current.label];
  const toggle = (key: PlanOptionKey, on: boolean) =>
    setChosen((list) => (on ? [...new Set([...list, key])] : list.filter((value) => value !== key)));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.subscription}</h1>
        <p className="text-sm text-muted-foreground">{t.subscriptionHint}</p>
      </div>

      {readOnly ? (
        <Alert variant="destructive" data-testid={readOnly.reason === "TRIAL_ENDED" ? "trial-ended" : "subscription-ended"}>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {readOnly.reason === "TRIAL_ENDED" ? t.trialEnded(formatTrialDay(readOnly.since)) : t.subscriptionEnded(formatTrialDay(readOnly.since))}
            </span>
            {/* Impayé pour de bon : l'abonnement existe encore chez Stripe, régler la facture suffit. */}
            {current.onlinePayment && current.hasSubscription ? (
              <Button size="sm" variant="outline" loading={portal.isPending} onClick={() => portal.mutate()}>
                Mettre à jour le paiement
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {current.paymentPendingAt ? (
        <Alert variant="info" data-testid="payment-pending">
          <AlertDescription>
            {t.paymentPending(frenchDay(current.paymentPendingAt))}
            {current.firstPaymentFailedAt ? ` ${t.paymentPendingClosed}` : null}
          </AlertDescription>
        </Alert>
      ) : current.firstPaymentFailedAt ? (
        <Alert variant="destructive" data-testid="first-payment-failed">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{t.firstPaymentFailed(frenchDay(current.firstPaymentFailedAt))}</span>
            {current.onlinePayment && current.hasPortal ? (
              <Button size="sm" variant="outline" loading={portal.isPending} onClick={() => portal.mutate()}>
                Voir la facture
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {current.paymentFailedAt && !current.paymentPendingAt && !readOnly ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Le dernier paiement a échoué le {frenchDay(current.paymentFailedAt)}. Mettez à jour votre moyen de
              paiement : vos fonctions restent ouvertes en attendant.
            </span>
            {current.onlinePayment && current.hasSubscription ? (
              <Button size="sm" variant="outline" loading={portal.isPending} onClick={() => portal.mutate()}>
                Mettre à jour le paiement
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Lecture seule : aucune offre en cours à montrer, seulement le choix à faire. */}
      {readOnly ? null : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t.tier} {PLAN_TIER_INFO[current.tier].label}
              <span className="ml-2 text-sm font-normal text-muted-foreground">{t.clientsPerDay(PLAN_TIER_INFO[current.tier].maxClientsPerDay)}</span>
            </CardTitle>
            <CardDescription>{sourceText}</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-lg border" data-testid="plan-current">
              <li className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-sm font-medium">{t.base}</span>
                <Badge variant="success">{t.baseHint}</Badge>
              </li>
              {PLAN_OPTION_KEYS.map((key) => {
                const info = PLAN_OPTION_INFO[key];
                const included = current.options[key];
                return (
                  <li key={key} className="flex items-center justify-between gap-4 px-4 py-3">
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {!info.available ? (
                          <Clock className="h-4 w-4 text-muted-foreground" aria-hidden />
                        ) : included ? (
                          <Check className="h-4 w-4 text-success" aria-hidden />
                        ) : (
                          <Lock className="h-4 w-4 text-muted-foreground" aria-hidden />
                        )}
                        {info.label}
                      </span>
                      <span className="block text-xs text-muted-foreground">{info.description}</span>
                    </span>
                    <Badge className="shrink-0 whitespace-nowrap" variant={!info.available ? "outline" : included ? "success" : "secondary"}>
                      {!info.available ? t.soon : included ? t.included : t.notIncludedShort}
                    </Badge>
                  </li>
                );
              })}
            </ul>
            {current.onlinePayment && current.hasSubscription ? (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button variant="outline" loading={portal.isPending} onClick={() => portal.mutate()}>
                  <CreditCard className="mr-2 h-4 w-4" aria-hidden />
                  Gérer l&apos;abonnement
                </Button>
                <p className="text-xs text-muted-foreground">Ajouter ou retirer une option, changer de palier, factures et moyen de paiement.</p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      {!current.hasSubscription || current.onlinePayment ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{current.hasSubscription ? "Changer d'offre" : "Choisir mon offre"}</CardTitle>
            <CardDescription>
              Le socle est toujours compris ; ajoutez les options utiles. Prix {vat.perMonth}, sans engagement. {vat.note}. Mise en service
              (import du catalogue et des clients, formation) : {PLAN_ONBOARDING_FEE.min} à {PLAN_ONBOARDING_FEE.max} €, offerte avec un engagement d&apos;un an.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Select value={tier} onValueChange={(value) => setTier(value as PlanTier)}>
              <SelectTrigger aria-label={t.tier} className="h-auto min-h-11 w-full gap-3 text-left sm:w-auto [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PLAN_TIERS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {PLAN_TIER_INFO[value].label} · {t.clientsPerDay(PLAN_TIER_INFO[value].maxClientsPerDay)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ul className="divide-y rounded-lg border">
              <li className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-sm font-medium">{t.base}</span>
                <span className="text-sm tabular-nums">{euros(PLAN_PRICES.base[tier])}</span>
              </li>
              {PLAN_OPTION_KEYS.map((key) => {
                const info = PLAN_OPTION_INFO[key];
                return (
                  <li key={key} className="flex items-center justify-between gap-4 px-4 py-3">
                    <label htmlFor={`choice-${key}`} className="min-w-0 flex-1 text-sm font-medium">
                      {info.label}
                      {!info.available ? <span className="ml-2 text-xs font-normal text-muted-foreground">({t.soon})</span> : null}
                    </label>
                    <span className="text-sm tabular-nums text-muted-foreground">{euros(PLAN_PRICES[key][tier])}</span>
                    <Switch id={`choice-${key}`} checked={chosen.includes(key)} disabled={!info.available} onCheckedChange={(on) => toggle(key, on)} />
                  </li>
                );
              })}
            </ul>
            <details className="text-sm text-muted-foreground">
              <summary className="cursor-pointer">Ce que contient le socle</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {PLAN_BASE_FEATURES.map((feature) => <li key={feature}>{feature}</li>)}
              </ul>
            </details>
            {current.checkoutOpen && !current.hasSubscription ? (
              <TermsCheckbox
                document="cgv"
                error={termsError}
                checked={acceptedTerms}
                onChange={(event) => {
                  setAcceptedTerms(event.target.checked);
                  setTermsError(undefined);
                }}
              />
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm tabular-nums">
                {t.total} : <span className="text-lg font-semibold">{euros(total)}</span>
              </p>
              {current.onlinePayment && current.hasSubscription ? (
                <Button loading={update.isPending} onClick={() => update.mutate()}>Mettre à jour l&apos;abonnement</Button>
              ) : current.checkoutOpen && !current.hasSubscription ? (
                <Button
                  loading={checkout.isPending}
                  onClick={() => (TERMS.cgv.draft || acceptedTerms ? checkout.mutate() : setTermsError(TERMS_REQUIRED_MESSAGE.cgv))}
                >
                  Payer en ligne
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">Le paiement en ligne n&apos;est pas encore ouvert. {t.contact}</p>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card data-testid="company-data">
        <CardHeader>
          <CardTitle className="text-base">{t.dataTitle}</CardTitle>
          <CardDescription>{t.dataHint}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {keptUntil ? <p className="text-sm font-medium">{keptUntil < formatCalendarDate(zonedTodayDate(new Date())) ? t.dataKeptPast : t.dataKeptUntil(formatTrialDay(keptUntil))}</p> : null}
          <Button variant="outline" loading={download.isPending} onClick={() => download.mutate()}>
            <Download className="mr-2 h-4 w-4" aria-hidden />
            {t.dataDownload}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
