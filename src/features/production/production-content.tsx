"use client";

import { useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Check, ChevronRight, Lock, Printer, Tag } from "lucide-react";
import { DayLockFailedAlert } from "@/features/orders/day-lock-failed-alert";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { DeliveryDayPicker, parisDateKey } from "@/components/shared/delivery-day-picker";
import { WholeNumberInput } from "@/components/shared/whole-number-input";
import type { PreparationLine, PreparationSheet, ProductionDay, ProductionShop, ProductionTotalProduct } from "@/domains/production/production.types";
import { MAX_PACKAGES } from "@/domains/round/round-rules";
import { useProductionDay, useSetPrepared } from "@/features/production/hooks";
import { PrintArea, type PrintKind } from "@/features/production/print-area";
import { ProductDetailDialog } from "@/features/production/product-detail-dialog";
import { ShortageDialog } from "@/features/production/shortage-dialog";
import { deadlineLabel, longDeliveryDateLabel } from "@/lib/format/delivery-date";
import { fr } from "@/lib/i18n/fr";
import { cn } from "@/lib/utils";
import { useSpaceNames } from "@/hooks/use-space-names";
import type { SpaceKey } from "@/lib/company/space-names";

const t = fr.production;
type View = "totals" | "sheets" | "rounds" | "shops";
const VIEWS: View[] = ["totals", "sheets", "rounds", "shops"];

/**
 * BOU-1 — espaces de production pensés tablette : gros boutons, une date, plusieurs vues. Chaque espace coche
 * « préparée » et signale les manquants pour ses produits. RETOURS-3 : le titre est le nom choisi par le gérant.
 */
export function ProductionContent({ space = "production" }: { space?: SpaceKey } = {}) {
  const title = useSpaceNames()[space];
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const date = params.get("date") ?? parisDateKey(1);
  const requestedView = (VIEWS.includes(params.get("view") as View) ? params.get("view") : "totals") as View;
  const day = useProductionDay(date);
  const [printKind, setPrintKind] = useState<PrintKind>("sheets");
  const [packages, setPackages] = useState<Record<string, number>>({});
  const [shortageLine, setShortageLine] = useState<PreparationLine | null>(null);

  const update = useCallback(
    (changes: Record<string, string>) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) next.set(key, value);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router]
  );

  // COLIS-2 : nombre enregistré si la commande est préparée, sinon celui en cours de saisie. Rien par défaut.
  const counts: Record<string, number> = {};
  for (const sheet of day.data?.sheets ?? []) {
    const count = sheet.prepared ? sheet.packages : packages[sheet.orderId] ?? sheet.packages;
    if (count) counts[sheet.orderId] = count;
  }

  const print = (kind: PrintKind) => {
    if (kind === "labels") {
      const sheets = day.data?.sheets ?? [];
      const missing = sheets.filter((sheet) => !counts[sheet.orderId]).length;
      if (missing === sheets.length) {
        toast.error(t.labelsNone);
        return;
      }
      if (missing > 0) toast.warning(t.labelsMissing(missing));
    }
    setPrintKind(kind);
    // Laisse React rendre la bonne zone d'impression avant d'ouvrir la boîte d'impression.
    window.setTimeout(() => window.print(), 50);
  };

  if (day.isLoading && !day.data) return <PageSkeleton />;
  const data = day.data;
  // RETOURS-3 : les quatre onglets sont toujours là ; « Par client » et « Par tournée » se remplissent à l'heure limite.
  const view = requestedView;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-muted-foreground">{longDeliveryDateLabel(date)}</p>
        </div>
        {data?.closed && data.sheets.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="lg" className="max-sm:h-9 max-sm:px-3 max-sm:text-sm" onClick={() => print("sheets")}>
              <Printer /> {t.printSheets}
            </Button>
            <Button variant="outline" size="lg" className="max-sm:h-9 max-sm:px-3 max-sm:text-sm" onClick={() => print("labels")}>
              <Tag /> {t.printLabels}
            </Button>
          </div>
        ) : null}
      </div>

      <DeliveryDayPicker
        large
        value={date}
        label={t.date}
        onChange={(value) => update({ date: value })}
        shortcuts={[
          { days: 0, label: fr.adminOrders.today },
          { days: 1, label: fr.adminOrders.tomorrow },
          { days: 2, label: fr.adminOrders.afterTomorrow },
        ]}
      />

      {day.error ? (
        <Alert variant="destructive">
          <AlertDescription>{day.error instanceof Error ? day.error.message : fr.common.loadError}</AlertDescription>
        </Alert>
      ) : null}

      {data ? (
        <>
          <DayLockFailedAlert show={data.lockFailed} />
          {data.closed ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="production-state">
              <Lock className="h-4 w-4" aria-hidden /> {t.closedSince(deadlineLabel(data.cutoffAt))} {t.orderCount(data.orderCount)} · {t.itemCount(data.itemCount)}
            </p>
          ) : (
            <Alert className="border-warning/40 bg-warning-subtle" data-testid="production-state">
              <AlertTitle>{t.open(deadlineLabel(data.cutoffAt))}</AlertTitle>
              <AlertDescription>{t.provisionalHint}</AlertDescription>
            </Alert>
          )}

          {/* BOU-02, BOU-03 et RETOURS-3 : quatre onglets, toujours affichés. */}
          <div role="tablist" aria-label={title} className="inline-flex flex-wrap gap-1 rounded-2xl border bg-card p-1">
              {VIEWS.map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={view === key}
                  onClick={() => update({ view: key })}
                  className={cn(
                    "min-h-11 rounded-xl px-3 text-sm font-medium transition-colors sm:min-h-12 sm:px-5 sm:text-base",
                    view === key ? "bg-primary text-primary-foreground" : "hover:bg-muted"
                  )}
                >
                  {t.tabs[key]}
                </button>
              ))}
          </div>

          {view === "totals" ? <Totals day={data} /> : null}
          {view === "shops" ? <Shops shops={data.shops} selected={params.get("shop")} onSelect={(shop) => update({ shop })} /> : null}
          {data.closed && view === "sheets" ? (
            <Sheets day={data} packages={counts} onPackages={(orderId, value) => setPackages((all) => ({ ...all, [orderId]: value }))} onShortage={setShortageLine} />
          ) : null}
          {data.closed && view === "rounds" ? <Rounds day={data} /> : null}
          {!data.closed && (view === "sheets" || view === "rounds") ? (
            <div className="rounded-2xl border border-dashed p-10 text-center text-lg text-muted-foreground" data-testid="production-after-cutoff">
              {t.afterCutoff(deadlineLabel(data.cutoffAt))}
            </div>
          ) : null}

          <PrintArea day={data} kind={printKind} packages={counts} spaceName={title} />
          <ShortageDialog date={date} line={shortageLine} onClose={() => setShortageLine(null)} />
        </>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// BOU-01 : total à produire
// ---------------------------------------------------------------------------

function Totals({ day }: { day: ProductionDay }) {
  const [opened, setOpened] = useState<ProductionTotalProduct | null>(null);
  if (day.totals.length === 0) {
    return <div className="rounded-2xl border border-dashed p-10 text-center text-lg text-muted-foreground">{t.empty}</div>;
  }
  return (
    <section aria-label={t.totalsTitle} className="space-y-4">
      <div className="flex items-center gap-3">
        <h2 className="text-xl font-semibold">{t.totalsTitle}</h2>
        {day.provisional ? <Badge variant="warning">{t.provisional}</Badge> : null}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {day.totals.map((category) => (
          <Card key={category.id} className={cn(day.provisional && "border-dashed")} data-testid={`total-category-${category.name}`}>
            <CardHeader className="flex flex-row items-baseline justify-between space-y-0 pb-2">
              <CardTitle className="text-lg">{category.name}</CardTitle>
              <span className="text-sm text-muted-foreground tabular-nums">{category.quantity}</span>
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {category.products.map((product) => {
                  const content = (
                    <>
                      <span className="text-base">
                        {product.name} <span className="text-sm text-muted-foreground">· {product.unit}</span>
                        {product.shopQuantity || product.privateQuantity ? (
                          <span className="block text-sm text-muted-foreground" data-testid={`total-split-${product.name}`}>
                            {t.split({
                              clients: product.quantity - (product.shopQuantity ?? 0) - (product.privateQuantity ?? 0),
                              shops: product.shopQuantity ?? 0,
                              privates: product.privateQuantity ?? 0,
                            })}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className={cn("text-2xl font-semibold tabular-nums", day.provisional && "text-muted-foreground")}>{product.quantity}</span>
                        {day.details ? <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden /> : null}
                      </span>
                    </>
                  );
                  return (
                    <li key={product.productId} data-testid={`total-${product.name}`}>
                      {day.details ? (
                        // RETOURS-1 : le pâtissier ouvre « pour qui » (client, inscription, instructions, allergènes).
                        <button
                          type="button"
                          className="-mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-muted"
                          onClick={() => setOpened(product)}
                          aria-label={`${product.name} : voir pour qui`}
                        >
                          {content}
                        </button>
                      ) : (
                        <div className="flex items-center justify-between gap-3 py-2.5">{content}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
      <ProductDetailDialog product={opened} detail={opened ? day.details?.[opened.productId] ?? null : null} onClose={() => setOpened(null)} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// RETOURS-3 : par point de vente (envois du jour et commandes sur mesure)
// ---------------------------------------------------------------------------

function Shops({ shops, selected, onSelect }: { shops: ProductionShop[]; selected: string | null; onSelect: (shop: string) => void }) {
  if (shops.length === 0) {
    return <div className="rounded-2xl border border-dashed p-10 text-center text-lg text-muted-foreground">{t.shopsEmpty}</div>;
  }
  const current = shops.find((shop) => shop.merchantId === selected) ?? null;
  const shown = current ? [current] : shops;
  const chip = (key: string, label: string, active: boolean, count?: number) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      onClick={() => onSelect(key)}
      className={cn(
        "min-h-11 rounded-full border px-4 text-sm font-medium transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"
      )}
    >
      {label}
      {count !== undefined ? <span className="ml-2 tabular-nums opacity-70">{count}</span> : null}
    </button>
  );
  return (
    <section aria-label={t.shopsTitle} className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">{t.shopsTitle}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t.shopsHint}</p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t.shopsTitle} data-testid="production-shop-filter">
        {chip("all", t.allShops, !current)}
        {shops.map((shop) => chip(shop.merchantId, shop.name, current?.merchantId === shop.merchantId, shop.itemCount))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {shown.map((shop) => (
          <Card key={shop.merchantId} data-testid={`production-shop-${shop.name}`}>
            <CardHeader className="flex flex-row items-baseline justify-between gap-3 space-y-0 pb-2">
              <CardTitle className="min-w-0 text-lg">{shop.name}</CardTitle>
              <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{t.shopItems(shop.itemCount)}</span>
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {shop.lines.map((line, index) => (
                  <li key={`${line.productId}-${index}`} className="flex items-start justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block text-base">
                        {line.name} <span className="text-sm text-muted-foreground">· {line.unit}</span>
                      </span>
                      <span className="block text-xs text-muted-foreground">{line.categoryName}</span>
                      {line.detail ? <span className="mt-0.5 block text-sm">{line.detail}</span> : null}
                    </span>
                    <span className="shrink-0 text-2xl font-semibold tabular-nums">{line.quantity}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// BOU-02, BOU-05, BOU-06 : bons de préparation
// ---------------------------------------------------------------------------

function where(sheet: PreparationSheet) {
  return sheet.round ? `${sheet.round.name} · ${t.stop(sheet.stopSequence ?? 0, sheet.stopCount ?? 0)}` : t.noRound;
}

function Sheets({
  day,
  packages,
  onPackages,
  onShortage,
}: {
  day: ProductionDay;
  packages: Record<string, number>;
  onPackages: (orderId: string, value: number) => void;
  onShortage: (line: PreparationLine) => void;
}) {
  const setPrepared = useSetPrepared(day.date);
  if (day.sheets.length === 0) return <div className="rounded-2xl border border-dashed p-10 text-center text-lg text-muted-foreground">{t.empty}</div>;
  // Lot 1, demande 1 : bons séparés par tournée et par moment (« Sud matin », « Sud soir »…), dans l'ordre des créneaux.
  const groups: { label: string; sheets: PreparationSheet[] }[] = [];
  for (const sheet of day.sheets) {
    const group = groups.find((item) => item.label === sheet.slotLabel);
    if (group) group.sheets.push(sheet);
    else groups.push({ label: sheet.slotLabel, sheets: [sheet] });
  }
  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group.label || "-"} className="space-y-3" data-testid={`sheet-group-${group.label}`} aria-label={group.label || t.noRound}>
          {group.label ? <h3 className="text-lg font-semibold">{group.label} <span className="text-sm font-normal text-muted-foreground">· {t.groupOrders(group.sheets.length)}</span></h3> : null}
          <div className="grid gap-4 xl:grid-cols-2">
            {group.sheets.map((sheet) => (
              <Card key={sheet.orderId} className={cn(sheet.prepared && "border-success/50 bg-success-subtle/30")} data-testid={`sheet-${sheet.merchant.name}`}>
                <CardHeader className="space-y-1 pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="text-lg">{sheet.merchant.name}</CardTitle>
                    {sheet.shortage ? <Badge variant="error">{t.shortage}</Badge> : null}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {sheet.slotLabel} · {where(sheet)} · {sheet.reference}
                  </p>
                  {sheet.notes ? <p className="rounded-md bg-warning-subtle px-2 py-1 text-sm font-medium text-warning" data-testid="sheet-notes">⚠ {sheet.notes}</p> : null}
                </CardHeader>
                <CardContent className="space-y-4">
                  <ul className="divide-y">
                    {sheet.lines.map((line) => {
                      const short = line.quantityDelivered !== null && line.quantityDelivered < line.quantityOrdered;
                      return (
                        <li key={line.lineId} className="flex items-center gap-3 py-2" data-testid={`sheet-line-${line.name}`}>
                          <div className="min-w-0 flex-1">
                            <p className="text-base font-medium">{line.name}</p>
                            <p className="text-xs text-muted-foreground">{line.categoryName} · {line.unit}</p>
                            {line.detail ? <p className="text-sm font-medium text-brand" data-testid="sheet-line-detail">{line.detail}</p> : null}
                          </div>
                          <span className={cn("text-xl font-semibold tabular-nums", short && "text-error")}>
                            {short ? t.deliveredOf(line.quantityDelivered!, line.quantityOrdered) : line.quantityOrdered}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-touch"
                            aria-label={t.reportShortage(line.name)}
                            disabled={sheet.status === "DELIVERED"}
                            onClick={() => onShortage(line)}
                          >
                            <AlertTriangle />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm">
                      {t.packages}
                      <WholeNumberInput
                        id={`packages-${sheet.orderId}`}
                        max={MAX_PACKAGES}
                        value={packages[sheet.orderId] ?? null}
                        disabled={sheet.prepared}
                        required
                        onChange={(value) => onPackages(sheet.orderId, value)}
                        aria-label={t.packagesOf(sheet.merchant.name)}
                        className="h-11 w-20 text-center text-base tabular-nums"
                      />
                    </label>
                    <Button
                      type="button"
                      size="lg"
                      variant={sheet.prepared ? "outline" : "brand"}
                      className="ml-auto min-w-48"
                      aria-pressed={sheet.prepared}
                      disabled={sheet.status === "DELIVERED"}
                      loading={setPrepared.isPending && setPrepared.variables?.orderId === sheet.orderId}
                      onClick={() => {
                        const count = packages[sheet.orderId];
                        if (!sheet.prepared && !count) {
                          toast.error(t.packagesRequired);
                          document.getElementById(`packages-${sheet.orderId}`)?.focus();
                          return;
                        }
                        // Décocher efface le nombre enregistré : il reste proposé à l'écran pour être corrigé.
                        if (count) onPackages(sheet.orderId, count);
                        setPrepared.mutate(
                          { orderId: sheet.orderId, prepared: !sheet.prepared, packages: count },
                          {
                            onSuccess: (result) => toast.success(sheet.prepared ? t.unpreparedDone : result.status === "PREPARED" ? t.preparedDone : t.spaceDone),
                            onError: (error) => toast.error(error.message),
                          }
                        );
                      }}
                    >
                      {sheet.prepared ? <><Check /> {t.prepared}</> : t.markPrepared}
                    </Button>
                  </div>
                  {sheet.waitingOtherSpace ? <p className="text-right text-sm text-muted-foreground" data-testid="sheet-waiting">{t.waitingOtherSpace}</p> : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// BOU-03 : par tournée, dans l'ordre de chargement
// ---------------------------------------------------------------------------

function Rounds({ day }: { day: ProductionDay }) {
  const sheets = new Map(day.sheets.map((sheet) => [sheet.orderId, sheet]));
  return (
    <div className="space-y-4">
      <Alert>
        <AlertTitle>{t.loadingOrder}</AlertTitle>
        <AlertDescription>{t.loadingHint}</AlertDescription>
      </Alert>
      {day.rounds.length === 0 ? <div className="rounded-2xl border border-dashed p-10 text-center text-lg text-muted-foreground">{t.empty}</div> : null}
      <div className="grid gap-4 xl:grid-cols-2">
        {day.rounds.map((round) => (
          <Card key={round.id ?? "none"} data-testid={`loading-${round.name}`}>
            <CardHeader className="pb-2">
              <CardTitle className="text-lg">{round.name}</CardTitle>
              {round.slotLabel ? <p className="text-sm text-muted-foreground">{round.slotLabel}</p> : null}
            </CardHeader>
            <CardContent>
              <ol className="space-y-2">
                {round.orderIds.map((orderId, index) => {
                  const sheet = sheets.get(orderId)!;
                  return (
                    <li key={orderId} className="flex items-center gap-3 rounded-xl border p-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-semibold tabular-nums">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-medium">{sheet.merchant.name}</p>
                        <p className="text-sm text-muted-foreground">
                          {sheet.round ? t.stop(sheet.stopSequence ?? 0, sheet.stopCount ?? 0) : t.noRound} · {t.itemCount(sheet.itemCount)}
                          {index === 0 && round.id ? ` · ${t.loadFirst}` : ""}
                          {index === round.orderIds.length - 1 && round.id && round.orderIds.length > 1 ? ` · ${t.loadLast}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {sheet.prepared ? <Badge variant="success">{t.prepared}</Badge> : null}
                        {sheet.shortage ? <Badge variant="error">{t.shortage}</Badge> : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
