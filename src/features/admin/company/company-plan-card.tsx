"use client";

import { subscriptionVatWording } from "@/domains/billing/subscription-vat";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  PLAN_OPTION_INFO,
  PLAN_OPTION_KEYS,
  PLAN_PRICES,
  PLAN_TIER_INFO,
  PLAN_TIERS,
  allOptions,
  billingLabel,
  planMonthlyTotal,
  type BillingLabel,
  type CompanyPlan,
  type PlanOptions,
  type PlanTier,
} from "@/domains/company/plan";
import { fr } from "@/lib/i18n/fr";

const t = fr.plan;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "Erreur serveur");
  return json.data as T;
}

const euros = (value: number) => `${value} €`;

const ADMIN_SOURCE: Record<BillingLabel, string> = {
  default: t.sourceDefault,
  manual: t.sourceManual,
  ended: t.sourceStripeEnded,
  none: t.sourceNone,
  test: t.sourceTest,
  stripe: t.sourceStripe,
};

/** STRIPE-1 (PLA-02, PLA-04) : palier et options d'une entreprise, réglés à la main par le super-administrateur. */
export function CompanyPlanCard({ companyId }: { companyId: string }) {
  const qc = useQueryClient();
  const key = ["admin", "company-plan", companyId];
  const plan = useQuery({ queryKey: key, queryFn: () => call<CompanyPlan>(`/api/admin/companies/${companyId}/plan`) });
  const [tier, setTier] = useState<PlanTier>("start");
  const [options, setOptions] = useState<PlanOptions>(allOptions(true));
  // Valeurs posées une seule fois au chargement : un réglage en cours n'est jamais écrasé.
  const loaded = useRef(false);
  useEffect(() => {
    if (!plan.data || loaded.current) return;
    loaded.current = true;
    setTier(plan.data.tier);
    setOptions({ ...plan.data.options });
  }, [plan.data]);
  const save = useMutation({
    mutationFn: () =>
      call<CompanyPlan>(`/api/admin/companies/${companyId}/plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier, options }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(key, data);
      toast.success(t.adminSaved);
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const label = plan.data ? billingLabel(plan.data.billing) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t.adminTitle}</CardTitle>
        <CardDescription>{t.adminHint}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          data-testid="company-plan"
          aria-busy={!plan.data}
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="flex flex-wrap items-end gap-4">
            <FormField label={t.tier} className="w-full sm:w-auto">
              <Select value={tier} onValueChange={(value) => setTier(value as PlanTier)}>
                {/* Libellé du palier en entier : largeur selon le texte, retour à la ligne sur téléphone. */}
                <SelectTrigger aria-label={t.tier} className="h-auto min-h-11 w-full gap-3 text-left sm:w-auto [&>span]:line-clamp-none"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PLAN_TIERS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {PLAN_TIER_INFO[value].label} · {t.clientsPerDay(PLAN_TIER_INFO[value].maxClientsPerDay)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            {label ? (
              <Badge variant="outline">
                {ADMIN_SOURCE[label]}
                {plan.data?.billing.paymentPendingAt ? " Prélèvement en cours." : null}
              </Badge>
            ) : null}
          </div>
          <ul className="divide-y rounded-lg border">
            {PLAN_OPTION_KEYS.map((option) => (
              <li key={option} className="flex items-center justify-between gap-4 px-4 py-3">
                <label htmlFor={`plan-${option}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block text-sm font-medium">
                    {PLAN_OPTION_INFO[option].label}
                    {!PLAN_OPTION_INFO[option].available ? <span className="ml-2 text-xs font-normal text-muted-foreground">({t.soon})</span> : null}
                  </span>
                  <span className="block text-xs text-muted-foreground tabular-nums">{euros(PLAN_PRICES[option][tier])} {subscriptionVatWording().perMonthShort}</span>
                </label>
                <Switch
                  id={`plan-${option}`}
                  checked={options[option]}
                  onCheckedChange={(checked) => setOptions((current) => ({ ...current, [option]: checked }))}
                />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground tabular-nums">
              {t.total} : <span className="font-semibold text-foreground">{euros(planMonthlyTotal(tier, options))}</span>
            </p>
            <Button type="submit" variant="outline" loading={save.isPending} disabled={!plan.data}>{fr.common.save}</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
