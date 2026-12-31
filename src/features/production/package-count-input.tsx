"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { MAX_PACKAGES, parsePackageCount } from "@/features/production/package-count";
import { fr } from "@/lib/i18n/fr";

interface PackageCountInputProps {
  merchantName: string;
  value: number;
  onChange: (value: number) => void;
}

/** BOU-04 : le champ peut rester vide pendant la saisie ; laissé vide, il reprend le dernier nombre valable. */
export function PackageCountInput({ merchantName, value, onChange }: PackageCountInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <Input
      type="number"
      inputMode="numeric"
      min={1}
      max={MAX_PACKAGES}
      value={draft ?? String(value)}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const count = parsePackageCount(event.target.value);
        setDraft(count === null ? event.target.value : String(count));
        if (count !== null) onChange(count);
      }}
      onBlur={() => setDraft(null)}
      aria-label={fr.production.packagesOf(merchantName)}
      className="h-11 w-20 text-center text-base tabular-nums"
    />
  );
}
