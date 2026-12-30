"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SubscriptionRow, SubscriptionStateKey } from "@/domains/admin/subscriptions.service";
import { CHART_COLORS, DailyLineChart, type DailyLine } from "@/features/admin/home/daily-line-chart";
import { HomeCard } from "@/features/admin/home/home-card";
import { useAdminSubscriptions } from "@/features/admin/hooks";
import { isInitialQueryLoading } from "@/lib/query/is-initial-loading";

const STATE: Record<SubscriptionStateKey, { label: string; variant: "success" | "warning" | "brand" | "secondary" | "destructive" }> = {
  REFUSED: { label: "Paiement refusé", variant: "destructive" },
  TRIAL: { label: "Essai", variant: "brand" },
  TRIAL_ENDED: { label: "Essai terminé, sans offre", variant: "warning" },
  PENDING: { label: "Prélèvement en cours", variant: "warning" },
  SUBSCRIBED: { label: "Abonnée", variant: "success" },
  ENDED: { label: "Abonnement terminé", variant: "secondary" },
  SUSPENDED: { label: "Suspendue", variant: "secondary" },
  MANUAL: { label: "Réglée par l'équipe", variant: "secondary" },
  TEST: { label: "Paiement de test", variant: "secondary" },
  NONE: { label: "Sans abonnement", variant: "secondary" },
};
const LINES: ReadonlyArray<DailyLine<"signups">> = [{ key: "signups", label: "Entreprises inscrites", short: "Inscriptions", ...CHART_COLORS.blue }];
const VISIT_LINES: ReadonlyArray<DailyLine<"home" | "pricing">> = [
  { key: "home", label: "Accueil", short: "Accueil", ...CHART_COLORS.blue },
  { key: "pricing", label: "Tarifs", short: "Tarifs", ...CHART_COLORS.orange },
];
const DEMO_LINES: ReadonlyArray<DailyLine<"demos">> = [{ key: "demos", label: "Démos lancées", short: "Démos", ...CHART_COLORS.blue }];
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const day = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Paris" });

function offer(row: SubscriptionRow) {
  if (!row.tierLabel) return "Pas encore choisie";
  return `${row.tierLabel} · ${row.optionCount} option${row.optionCount > 1 ? "s" : ""}`;
}

/** VITRINE-ADMIN : inscriptions et essais, abonnements et revenus (contenu choisi par Orso le 23 décembre 2026). */
export default function AdminSubscriptionsPage() {
  const { data, isLoading, error } = useAdminSubscriptions();
  if (isInitialQueryLoading(isLoading, data)) return <PageSkeleton />;
  if (error || !data) return <EmptyState icon={AlertTriangle} title="Données indisponibles" description="Impossible de lire les inscriptions et les abonnements." />;

  const { trials, refused, site } = data;
  const figures = [
    { label: "Inscriptions", value: String(data.signupsLast30Days), note: "ces 30 derniers jours" },
    { label: "Essais en cours", value: String(trials.running), note: `${trials.endingWithin7Days} à 7 jours ou moins de la fin · ${trials.endedWithoutPlan} terminé${trials.endedWithoutPlan > 1 ? "s" : ""} sans offre` },
    { label: "Abonnements actifs", value: String(data.activeSubscriptions), note: "paiements de test non comptés" },
    { label: "Revenu par mois", value: euros.format(data.monthlyEuros), note: "abonnements payés, au prix de la grille" },
    { label: "Paiements refusés", value: String(refused.count), note: refused.monthlyEuros > 0 ? `${euros.format(refused.monthlyEuros)} par mois à régulariser` : "rien à régulariser", alert: refused.count > 0 },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Abonnements</h1>
        <p className="mt-1 text-sm text-muted-foreground">Inscriptions, essais, abonnements et revenus, puis visites du site et démos.</p>
      </div>
      <section aria-label="Chiffres clés" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {figures.map((figure) => (
          <HomeCard as="article" key={figure.label} className="min-w-0" data-testid={`figure-${figure.label}`}>
            <h2 className="text-sm font-semibold text-muted-foreground">{figure.label}</h2>
            <p className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${figure.alert ? "text-error" : "text-foreground"}`}>{figure.value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{figure.note}</p>
          </HomeCard>
        ))}
      </section>
      <DailyLineChart
        series={data.series}
        lines={LINES}
        title="Inscriptions, 30 derniers jours"
        subtitle="Entreprises créées par jour, à l'heure de Paris."
        titleId="signups-chart-title"
        tableCaption="Entreprises inscrites par jour, 30 derniers jours"
      />
      {data.rows.length === 0 ? <p className="text-sm text-muted-foreground">Aucune entreprise inscrite.</p> : (
        <Table surface>
          <TableHeader>
            <TableRow>
              <TableHead>Entreprise</TableHead>
              <TableHead>État</TableHead>
              <TableHead>Offre</TableHead>
              <TableHead className="text-right">Par mois</TableHead>
              <TableHead>Inscrite le</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((row) => (
              <TableRow key={row.id} data-state={row.state}>
                <TableCell className="font-medium"><Link className="underline-offset-4 hover:underline" href={`/companies/${row.id}`}>{row.name}</Link></TableCell>
                <TableCell>
                  <Badge variant={STATE[row.state].variant}>{STATE[row.state].label}</Badge>
                  {row.daysLeft !== null ? <span className="ml-2 whitespace-nowrap text-sm text-muted-foreground">{row.daysLeft === 1 ? "dernier jour" : `${row.daysLeft} jours restants`}</span> : null}
                </TableCell>
                <TableCell>{offer(row)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.monthlyEuros === null ? "—" : euros.format(row.monthlyEuros)}</TableCell>
                <TableCell className="whitespace-nowrap">{day.format(new Date(row.createdAt))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <h2 className="pt-3 text-xl font-semibold tracking-tight">Site et démos</h2>
      <DailyLineChart
        series={site.series}
        lines={VISIT_LINES}
        title="Visites du site, 30 derniers jours"
        subtitle="Pages vues par jour, sans cookie : une personne qui revient compte à chaque fois. Comptées depuis le 30 décembre 2026."
        titleId="visits-chart-title"
        tableCaption="Pages vues par jour, accueil et tarifs, 30 derniers jours"
      />
      <DailyLineChart
        series={site.series}
        lines={DEMO_LINES}
        title="Démos lancées, 30 derniers jours"
        subtitle="Une démo par visiteur, même s'il ouvre plusieurs espaces. Comptées depuis le 30 décembre 2026."
        titleId="demos-chart-title"
        tableCaption="Démos lancées par jour, 30 derniers jours"
      />
      <HomeCard aria-labelledby="demo-spaces-title">
        <h3 id="demo-spaces-title" className="text-lg font-bold tracking-tight text-foreground">Espaces ouverts dans les démos</h3>
        <p className="mt-1 text-sm text-muted-foreground">Sur 30 jours. Un visiteur peut ouvrir plusieurs espaces.</p>
        <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
          {site.spaces.map((space) => (
            <div key={space.key} className="flex items-baseline justify-between gap-3 border-b border-border pb-2" data-testid={`demo-space-${space.key}`}>
              <dt className="text-sm">{space.label}</dt>
              <dd className="font-semibold tabular-nums">{space.count}</dd>
            </div>
          ))}
        </dl>
      </HomeCard>
    </div>
  );
}
