"use client";

import { useState, type ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { parseWholeNumber } from "@/lib/format/whole-number";

interface WholeNumberInputProps extends Omit<ComponentProps<typeof Input>, "type" | "min" | "max" | "value" | "onChange" | "onFocus" | "onBlur"> {
  max: number;
  /** Vide tant qu'aucun nombre n'a été saisi. */
  value: number | null;
  onChange: (value: number) => void;
}

/** Entier de 1 à `max`. Le champ peut rester vide pendant la saisie ; laissé vide, il reprend le dernier nombre valable. */
export function WholeNumberInput({ max, value, onChange, ...props }: WholeNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <Input
      {...props}
      type="number"
      inputMode="numeric"
      min={1}
      max={max}
      value={draft ?? String(value ?? "")}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const count = parseWholeNumber(event.target.value, max);
        setDraft(count === null ? event.target.value : String(count));
        if (count !== null) onChange(count);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
