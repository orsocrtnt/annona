"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { AddressFieldsGroup } from "@/components/addresses/address-fields-group";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useZones } from "@/features/settings/hooks";
import { useCreateShop, useUpdateShop, type ShopRow } from "@/features/shops/api";
import type { CreateShopInput } from "@/lib/validations/shop";

interface Values {
  name: string;
  address: string;
  postalCode: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
  accessInstructions: string;
  contactPhone: string;
  zoneId: string;
  /** Lot 2, demande 4 : code responsable, saisi seulement à la création. */
  managerCode: string;
}

function initialValues(shop?: ShopRow): Values {
  return {
    name: shop?.name ?? "",
    address: shop?.address ?? "",
    postalCode: shop?.postalCode ?? "",
    city: shop?.city ?? "",
    latitude: shop?.latitude ?? null,
    longitude: shop?.longitude ?? null,
    accessInstructions: shop?.accessInstructions ?? "",
    contactPhone: shop?.contactPhone ?? "",
    zoneId: shop?.zoneId ?? "",
    managerCode: "",
  };
}

function toInput(values: Values): CreateShopInput {
  return {
    name: values.name.trim(),
    address: values.address.trim(),
    postalCode: values.postalCode.trim() || null,
    city: values.city.trim() || null,
    latitude: values.latitude,
    longitude: values.longitude,
    accessInstructions: values.accessInstructions.trim() || null,
    contactPhone: values.contactPhone.trim() || null,
    zoneId: values.zoneId,
    managerCode: values.managerCode.trim(),
  };
}

/** LOT2-SUITES : création par le super-administrateur, avec les tournées et la route de l'entreprise consultée. */
export interface ShopDialogPlatform {
  zones: ReadonlyArray<{ id: string; name: string; active: boolean }>;
  create: (input: CreateShopInput) => Promise<unknown>;
}

/** Lot 2, demande 1 : création ou modification d'une boutique (nom, adresse, consignes d'accès, tournée). */
export function ShopDialog({ shop, open, onOpenChange, platform }: { shop?: ShopRow; open: boolean; onOpenChange: (open: boolean) => void; platform?: ShopDialogPlatform }) {
  const [values, setValues] = useState<Values>(() => initialValues(shop));
  const [error, setError] = useState<string | null>(null);
  const ownZones = useZones(open && !platform);
  const zones = platform?.zones ?? ownZones.data ?? [];
  const createOwn = useCreateShop();
  const createForCompany = useMutation({ mutationFn: async (input: CreateShopInput) => platform?.create(input) });
  const update = useUpdateShop(shop?.id ?? "");
  const pending = createOwn.isPending || createForCompany.isPending || update.isPending;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!values.name.trim()) return setError("Nom du point de vente : obligatoire.");
    if (!values.address.trim()) return setError("Adresse : obligatoire.");
    if (!values.zoneId) return setError("Choisissez la tournée du point de vente.");
    if (!shop && !/^\d{4,8}$/.test(values.managerCode.trim())) return setError("Code responsable : 4 à 8 chiffres.");
    setError(null);
    const { managerCode, ...fields } = toInput(values);
    const done = {
      onSuccess: () => {
        toast.success(shop ? "Point de vente enregistré" : "Point de vente créé", {
          description: shop
            ? undefined
            : platform
              ? "L'administrateur de l'entreprise crée ensuite l'accès Vente de sa tablette."
              : "Créez maintenant l'accès Vente de sa tablette.",
        });
        onOpenChange(false);
        if (!shop) setValues(initialValues());
      },
      onError: (failure: Error) => setError(failure.message),
    };
    if (shop) update.mutate(fields, done);
    else if (platform) createForCompany.mutate({ ...fields, managerCode }, done);
    else createOwn.mutate({ ...fields, managerCode }, done);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{shop ? `Modifier ${shop.name}` : "Nouveau point de vente"}</DialogTitle>
          <DialogDescription>
            Le point de vente reçoit chaque matin les envois de la production. Ce n&apos;est pas un client : il ne commande pas et ne reçoit pas de facture.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" data-testid="shop-form">
          <FormField label="Nom du point de vente" required>
            <Input value={values.name} onChange={(event) => setValues((current) => ({ ...current, name: event.target.value }))} placeholder="Centre-ville" />
          </FormField>
          <AddressFieldsGroup
            addressLabel="Adresse"
            required
            hidePreview
            values={{ address: values.address, city: values.city, postalCode: values.postalCode }}
            onChange={(next) => setValues((current) => ({ ...current, ...next }))}
            onCoordinates={(coords) => setValues((current) => ({ ...current, ...coords }))}
          />
          <FormField label="Tournée" hint="Le point de vente est livré le matin de cette tournée." required>
            <Select value={values.zoneId || undefined} onValueChange={(zoneId) => setValues((current) => ({ ...current, zoneId }))}>
              <SelectTrigger aria-label="Tournée" data-testid="shop-zone">
                <SelectValue placeholder="Choisir la tournée" />
              </SelectTrigger>
              <SelectContent>
                {zones.filter((zone) => zone.active || zone.id === values.zoneId).map((zone) => (
                  <SelectItem key={zone.id} value={zone.id}>{zone.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label="Consignes d'accès" hint="Lues par le livreur à l'arrêt (code, porte, horaires). 500 caractères au plus.">
            <textarea
              className="min-h-20 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={values.accessInstructions}
              maxLength={500}
              onChange={(event) => setValues((current) => ({ ...current, accessInstructions: event.target.value }))}
            />
          </FormField>
          {shop ? null : (
            <FormField label="Code responsable" hint="4 à 8 chiffres. Il ouvre « Produits et prix » sur la tablette ; donnez-le à la responsable du point de vente." required>
              <Input
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={values.managerCode}
                onChange={(event) => setValues((current) => ({ ...current, managerCode: event.target.value.replace(/\D/g, "") }))}
                data-testid="shop-manager-code"
              />
            </FormField>
          )}
          <FormField label="Téléphone du point de vente">
            <Input type="tel" value={values.contactPhone} onChange={(event) => setValues((current) => ({ ...current, contactPhone: event.target.value }))} />
          </FormField>
          {error ? <p role="alert" className="text-sm text-error">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button>
            <Button type="submit" variant="brand" loading={pending}>{shop ? "Enregistrer" : "Créer le point de vente"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
