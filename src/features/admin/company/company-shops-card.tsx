"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Boxes, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { CompanyShop, CompanyShops } from "@/domains/admin/company-shops.service";
import { shopCall } from "@/features/shops/shop-client";
import { ShopDialog } from "@/features/shops/shop-dialog";
import { StockTable } from "@/features/shops/stock-table";
import type { CreateShopInput } from "@/lib/validations/shop";

/** LOT2-SUITES (PLA-02) : points de vente d'une entreprise et leur stock, vus par le super-administrateur. */
export function CompanyShopsCard({ companyId }: { companyId: string }) {
  const qc = useQueryClient();
  const base = `/api/admin/companies/${encodeURIComponent(companyId)}`;
  const key = ["admin", "company-shops", companyId];
  const query = useQuery({ queryKey: key, queryFn: () => shopCall<CompanyShops>(`${base}/shops`) });
  const [creating, setCreating] = useState(false);
  const [showStock, setShowStock] = useState(false);
  const data = query.data;
  const canCreate = Boolean(data?.optionIncluded && data.zones.some((zone) => zone.active));

  const create = async (input: CreateShopInput) => {
    await shopCall<CompanyShop>(`${base}/shops`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
    void qc.invalidateQueries({ queryKey: key });
  };

  return (
    <Card data-testid="company-shops">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 space-y-0">
        <div className="space-y-1.5">
          <CardTitle>Points de vente</CardTitle>
          <CardDescription>L&apos;accès Vente de chaque tablette se crée depuis le compte administrateur de l&apos;entreprise.</CardDescription>
        </div>
        {data ? (
          <Button variant="outline" disabled={!canCreate} onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> Nouveau point de vente
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : null}
        {query.error ? <p role="alert" className="text-sm text-error">{query.error.message}</p> : null}
        {data && !data.optionIncluded ? (
          <p className="text-sm text-muted-foreground">L&apos;option « Points de vente et stock » n&apos;est pas incluse dans l&apos;offre : activez-la dans la carte de l&apos;offre pour en créer.</p>
        ) : null}
        {data?.optionIncluded && !canCreate ? (
          <p className="text-sm text-muted-foreground">Aucune tournée active : l&apos;entreprise doit d&apos;abord créer une tournée.</p>
        ) : null}
        {data && data.shops.length === 0 ? <p className="text-sm text-muted-foreground">Aucun point de vente.</p> : null}
        {data && data.shops.length > 0 ? (
          <ul className="divide-y">
            {data.shops.map((shop) => (
              <li key={shop.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-testid={`company-shop-${shop.name}`}>
                <div>
                  <p className="font-medium">{shop.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {[shop.address, [shop.postalCode, shop.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")} · Tournée : {shop.zoneName ?? "aucune"} ·{" "}
                    {shop.sellerCount === 0 ? "aucun accès Vente" : `${shop.sellerCount} accès Vente`}
                  </p>
                </div>
                {shop.active ? <Badge variant="success">Actif</Badge> : <Badge variant="outline">Désactivé</Badge>}
              </li>
            ))}
          </ul>
        ) : null}
        {data && data.shops.length > 0 ? (
          <Button variant="outline" aria-expanded={showStock} onClick={() => setShowStock((value) => !value)}>
            <Boxes className="h-4 w-4" /> {showStock ? "Masquer le stock" : "Voir le stock"}
          </Button>
        ) : null}
        {showStock ? <StockTable endpoint={`${base}/stock`} embedded /> : null}
      </CardContent>
      {data ? <ShopDialog key={`new-${creating}`} open={creating} onOpenChange={setCreating} platform={{ zones: data.zones, create }} /> : null}
    </Card>
  );
}
