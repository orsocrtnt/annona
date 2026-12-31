"use client";

import { useState } from "react";
import { MapPin, Pencil, Plus, Store } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { useShops, useUpdateShop, type ShopRow } from "@/features/shops/api";
import { ShopDialog } from "@/features/shops/shop-dialog";
import { CreateUserDialog } from "@/features/users/create-user-dialog";
import { PriceBoard } from "@/features/shops/price-board";
import { shopsApi } from "@/features/shops/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePermissions } from "@/hooks/use-permissions";

/** Lot 2, demande 4, vérification 6 : l'administrateur règle les prix boutique, sans code responsable. */
function ShopPricesDialog({ shop, open, onOpenChange }: { shop: ShopRow; open: boolean; onOpenChange: (open: boolean) => void }) {
  const qc = useQueryClient();
  const board = useQuery({ queryKey: ["shops", "prices", shop.id], queryFn: () => shopsApi.prices(shop.id), enabled: open });
  const save = useMutation({
    mutationFn: (prices: Parameters<typeof shopsApi.savePrices>[1]) => shopsApi.savePrices(shop.id, prices),
    onSuccess: (next) => {
      qc.setQueryData(["shops", "prices", shop.id], next);
      toast.success("Prix en point de vente enregistrés", { description: `Ils s'affichent aussitôt sur la tablette de ${shop.name}.` });
    },
    onError: (failure: Error) => toast.error(failure.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Prix en point de vente · {shop.name}</DialogTitle>
          <DialogDescription>Prix TTC payés par les particuliers dans ce point de vente. Chaque point de vente a ses propres prix.</DialogDescription>
        </DialogHeader>
        {board.error ? <p role="alert" className="text-sm text-error">{board.error.message}</p> : null}
        {board.data ? <PriceBoard key={board.dataUpdatedAt} board={board.data} saving={save.isPending} onSave={(prices) => save.mutate(prices)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Lot 2, demande 4 : l'administrateur réinitialise un code responsable oublié. */
function ResetCodeDialog({ shop, open, onOpenChange }: { shop: ShopRow; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [code, setCode] = useState("");
  const reset = useMutation({
    mutationFn: () => shopsApi.resetCode(shop.id, code),
    onSuccess: () => {
      toast.success("Code responsable réinitialisé", { description: "Donnez le nouveau code à la responsable du point de vente." });
      setCode("");
      onOpenChange(false);
    },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nouveau code responsable · {shop.name}</DialogTitle>
          <DialogDescription>L&apos;ancien code ne fonctionnera plus. La responsable pourra ensuite le changer depuis la tablette.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            reset.mutate();
          }}
        >
          <FormField label="Nouveau code (4 à 8 chiffres)" required error={reset.error?.message}>
            <Input inputMode="numeric" autoComplete="off" maxLength={8} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button>
            <Button type="submit" variant="brand" loading={reset.isPending} disabled={!/^\d{4,8}$/.test(code)}>Réinitialiser</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const SELLER_STATUS: Record<string, string> = {
  ACTIVE: "Actif",
  INACTIVE: "Désactivé",
  SUSPENDED: "Suspendu",
  PENDING_VERIFICATION: "Invitation en attente",
};

function ShopCard({ shop, canManage }: { shop: ShopRow; canManage: boolean }) {
  const [editing, setEditing] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const update = useUpdateShop(shop.id);
  return (
    <Card data-testid={`shop-${shop.name}`} className={shop.active ? undefined : "opacity-70"}>
      <CardHeader className="space-y-1 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Store className="h-5 w-5 text-brand" aria-hidden /> {shop.name}
          </CardTitle>
          <div className="flex items-center gap-2">
            {shop.active ? <Badge variant="success">Active</Badge> : <Badge variant="outline">Désactivée</Badge>}
            {canManage ? (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)} aria-label={`Modifier ${shop.name}`}>
                <Pencil className="h-4 w-4" /> Modifier
              </Button>
            ) : null}
          </div>
        </div>
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{[shop.address, [shop.postalCode, shop.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</span>
        </p>
        <p className="text-sm text-muted-foreground">
          Tournée : {shop.zoneName ?? "aucune"} · livrée le matin
          {shop.latitude === null ? " · position à régler (adresse non reconnue)" : ""}
        </p>
        {shop.accessInstructions ? <p className="text-sm text-muted-foreground">Consignes : {shop.accessInstructions}</p> : null}
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <p className="text-sm font-medium">Vente (tablette)</p>
          {shop.sellers.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun compte : créez-en un pour la tablette du point de vente.</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm" data-testid={`shop-sellers-${shop.name}`}>
              {shop.sellers.map((seller) => (
                <li key={seller.id} className="flex flex-wrap items-center gap-2">
                  <span>{seller.firstName} {seller.lastName}</span>
                  <span className="text-muted-foreground">{seller.email}</span>
                  <Badge variant="outline">{SELLER_STATUS[seller.status] ?? seller.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2">
            {shop.active ? <CreateUserDialog shop={{ id: shop.id, name: shop.name }} triggerLabel="Créer l'accès Vente" /> : null}
            <Button variant="outline" onClick={() => setPricing(true)} data-testid={`shop-prices-${shop.name}`}>Prix en point de vente</Button>
            <Button variant="outline" onClick={() => setResetting(true)}>Réinitialiser le code</Button>
            <Button
              variant="outline"
              loading={update.isPending}
              onClick={() =>
                update.mutate(
                  { active: !shop.active },
                  { onSuccess: () => toast.success(shop.active ? "Point de vente désactivé" : "Point de vente réactivé"), onError: (failure) => toast.error(failure.message) }
                )
              }
            >
              {shop.active ? "Désactiver" : "Réactiver"}
            </Button>
          </div>
        ) : null}
      </CardContent>
      {canManage ? <ShopDialog key={`${shop.id}-${editing}`} shop={shop} open={editing} onOpenChange={setEditing} /> : null}
      {canManage ? <ShopPricesDialog shop={shop} open={pricing} onOpenChange={setPricing} /> : null}
      {canManage ? <ResetCodeDialog shop={shop} open={resetting} onOpenChange={setResetting} /> : null}
    </Card>
  );
}

/** Lot 2, demande 9 : délai minimum entre une commande de gâteau et son retrait (48 h par défaut). */
function CakeLeadCard() {
  const qc = useQueryClient();
  const current = useQuery({
    queryKey: ["shops", "cake-settings"],
    queryFn: async () => {
      const res = await fetch("/api/shops/cake-settings");
      const json = (await res.json()) as { data?: { cakeOrderLeadHours: number }; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Erreur serveur");
      return json.data!;
    },
  });
  const [hours, setHours] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async (value: number) => {
      const res = await fetch("/api/shops/cake-settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cakeOrderLeadHours: value }) });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Erreur serveur");
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["shops", "cake-settings"] });
      toast.success("Délai des commandes sur mesure enregistré");
      setHours(null);
    },
    onError: (failure: Error) => toast.error(failure.message),
  });
  const value = hours ?? String(current.data?.cakeOrderLeadHours ?? "");
  return (
    <Card>
      <CardContent className="flex flex-wrap items-end gap-3 pt-6">
        <FormField label="Commandes sur mesure des particuliers : délai minimum avant le retrait (heures)">
          <Input inputMode="numeric" className="h-10 w-28" value={value} onChange={(event) => setHours(event.target.value.replace(/\D/g, ""))} data-testid="cake-lead-hours" />
        </FormField>
        <Button type="button" variant="outline" loading={save.isPending} disabled={hours === null || hours === ""} onClick={() => save.mutate(Number(hours))}>
          Enregistrer
        </Button>
      </CardContent>
    </Card>
  );
}

/** Lot 2, demande 1 : boutiques de l'entreprise et comptes vendeuse de leurs tablettes. */
export function ShopsContent() {
  const shops = useShops();
  const { can } = usePermissions();
  const canManage = can("shops:manage");
  const [creating, setCreating] = useState(false);
  if (shops.isLoading && !shops.data) return <PageSkeleton />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Points de vente</h1>
          <p className="mt-1 text-muted-foreground">Les points de vente de l&apos;entreprise : ils reçoivent chaque matin les envois de la production.</p>
        </div>
        {canManage ? (
          <Button variant="brand" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> Nouveau point de vente
          </Button>
        ) : null}
      </div>
      {shops.error ? <p role="alert" className="text-sm text-error">{shops.error.message}</p> : null}
      {canManage ? <CakeLeadCard /> : null}
      {shops.data && shops.data.length === 0 ? (
        <EmptyState icon={Store} title="Aucun point de vente" description="Créez le premier point de vente, puis l'accès Vente de sa tablette." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {(shops.data ?? []).map((shop) => <ShopCard key={shop.id} shop={shop} canManage={canManage} />)}
        </div>
      )}
      {canManage ? <ShopDialog key={`new-${creating}`} open={creating} onOpenChange={setCreating} /> : null}
    </div>
  );
}
