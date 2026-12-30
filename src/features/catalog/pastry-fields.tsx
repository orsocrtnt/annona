"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { ProductRow } from "@/domains/catalog/catalog.types";
import { centsToInput, formatCents } from "@/lib/format/money";
import { parseEurosToCents } from "@/lib/validations/catalog";

/** Lot 2, demande 3 : saisie d'une pâtisserie (format, tailles, recette) et durée de vente de tout produit. */
export interface PastryFieldsState {
  pastryFormat: "SMALL" | "LARGE";
  /** `price` : prix déjà enregistré de la taille, affiché tant qu'aucun prix à la part n'est saisi. */
  sizes: Array<{ servings: string; price: string }>;
  recipe: string;
  shelfLifeDays: string;
}

export function initialPastryFields(product: ProductRow | null): PastryFieldsState {
  return {
    pastryFormat: product?.pastryFormat ?? "SMALL",
    sizes: product?.sizes.length
      ? product.sizes.map((size) => ({ servings: String(size.servings), price: centsToInput(size.restaurantPriceCents) }))
      : [{ servings: "6", price: "" }, { servings: "8", price: "" }, { servings: "10", price: "" }],
    recipe: product?.recipe ?? "",
    shelfLifeDays: String(product?.shelfLifeDays ?? 1),
  };
}

export interface ParsedPastryFields {
  pastryFormat: "SMALL" | "LARGE";
  servings: number[];
  recipe: string | null;
  shelfLifeDays: number;
}

/** Lit la saisie ; renvoie un message d'erreur en français si elle est invalide. */
export function parsePastryFields(state: PastryFieldsState): ParsedPastryFields | string {
  const shelfLifeDays = Number(state.shelfLifeDays);
  if (!Number.isInteger(shelfLifeDays) || shelfLifeDays < 1 || shelfLifeDays > 60) return "Durée de vente : de 1 à 60 jours (jour de réception compris).";
  const sizes: number[] = [];
  if (state.pastryFormat === "LARGE") {
    for (const size of state.sizes) {
      if (!size.servings.trim()) continue;
      const servings = Number(size.servings);
      if (!Number.isInteger(servings) || servings < 1 || servings > 100) return "Chaque taille : un nombre de parts entre 1 et 100.";
      sizes.push(servings);
    }
    if (sizes.length === 0) return "Un produit à tailles a au moins une taille (par exemple 6, 8 ou 10 personnes).";
    if (new Set(sizes).size !== sizes.length) return "Deux tailles ont le même nombre de parts.";
  }
  return {
    pastryFormat: state.pastryFormat,
    servings: sizes,
    recipe: state.recipe.trim() || null,
    shelfLifeDays,
  };
}

/**
 * Champs pâtisserie. `partPrice` (administrateur) : prix à la part en cours de saisie, pour afficher le prix de chaque
 * taille ; le pâtissier ne voit ni ne saisit de prix ici (demande 3, règle).
 */
export function PastryFields({
  value,
  onChange,
  partPrice,
  showFormat = true,
}: {
  value: PastryFieldsState;
  onChange: (next: PastryFieldsState) => void;
  partPrice?: string;
  showFormat?: boolean;
}) {
  const set = (change: Partial<PastryFieldsState>) => onChange({ ...value, ...change });
  const partPriceCents = partPrice?.trim() ? parseEurosToCents(partPrice) : null;
  const sizePrice = (size: { servings: string; price: string }) => {
    if (partPriceCents !== null && size.servings) return `= ${formatCents(Number(size.servings) * partPriceCents)} HT`;
    return size.price ? `${size.price} € HT` : "";
  };
  const setSize = (index: number, change: Partial<{ servings: string; price: string }>) =>
    set({ sizes: value.sizes.map((size, position) => (position === index ? { ...size, ...change } : size)) });
  return (
    <div className="space-y-4" data-testid="pastry-fields">
      {showFormat ? (
        <FormField label="Format" required>
          <div role="radiogroup" aria-label="Format" className="flex flex-wrap gap-2">
            {(["SMALL", "LARGE"] as const).map((format) => (
              <Button
                key={format}
                type="button"
                role="radio"
                aria-checked={value.pastryFormat === format}
                variant={value.pastryFormat === format ? "brand" : "outline"}
                onClick={() => set({ pastryFormat: format })}
              >
                {format === "SMALL" ? "Petite pièce" : "Grand format"}
              </Button>
            ))}
          </div>
        </FormField>
      ) : null}
      {showFormat && value.pastryFormat === "LARGE" ? (
        <FormField label="Tailles proposées" hint={partPrice !== undefined ? "Nombre de parts de chaque taille." : "Nombre de parts de chaque taille. Les prix sont fixés par l'administrateur et les points de vente."} required>
          <div className="space-y-2">
            {value.sizes.map((size, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2" data-testid={`size-${index}`}>
                <Input
                  inputMode="numeric"
                  className="h-10 w-20 text-right tabular-nums"
                  value={size.servings}
                  onChange={(event) => setSize(index, { servings: event.target.value.replace(/\D/g, ""), price: "" })}
                  aria-label={`Taille ${index + 1} : nombre de parts`}
                />
                <span className="text-sm text-muted-foreground">personnes</span>
                {partPrice !== undefined ? <span className="min-w-28 text-sm font-medium tabular-nums" data-testid={`size-price-${index}`}>{sizePrice(size)}</span> : null}
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Retirer la taille ${size.servings || index + 1}`} onClick={() => set({ sizes: value.sizes.filter((_, position) => position !== index) })}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => set({ sizes: [...value.sizes, { servings: "", price: "" }] })}>
              <Plus className="h-4 w-4" /> Ajouter une taille
            </Button>
          </div>
        </FormField>
      ) : null}
      {showFormat ? (
        <FormField label="Recette" hint="Visible seulement par l'atelier et l'administration, jamais par la vente, les livreurs ni clients.">
          <textarea
            className="min-h-28 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={value.recipe}
            maxLength={10_000}
            onChange={(event) => set({ recipe: event.target.value })}
            data-testid="product-recipe"
          />
        </FormField>
      ) : null}
      <FormField label="Durée de vente en point de vente" hint="Nombre de jours de vente, jour de réception compris (2 = reçu lundi, vendu lundi et mardi)." required>
        <div className="flex items-center gap-2">
          <Input
            inputMode="numeric"
            className="h-10 w-20 text-right tabular-nums"
            value={value.shelfLifeDays}
            onChange={(event) => set({ shelfLifeDays: event.target.value.replace(/\D/g, "") })}
            data-testid="product-shelf-life"
          />
          <span className="text-sm text-muted-foreground">jour(s)</span>
        </div>
      </FormField>
    </div>
  );
}
