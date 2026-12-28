"use client";

import { forwardRef, useId, type InputHTMLAttributes } from "react";
import Link from "next/link";
import { TERMS, type TermsDocument } from "@/domains/legal/terms";

const LINK: Record<TermsDocument, { href: string; label: string }> = {
  cgu: { href: "/cgu", label: "conditions générales d'utilisation" },
  cgv: { href: "/cgv", label: "conditions générales de vente" },
};

type TermsCheckboxProps = { document: TermsDocument; error?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "id">;

/** CGU-1 : « J'accepte les … ». Jamais cochée d'avance ; absente tant que le texte est un projet. */
export const TermsCheckbox = forwardRef<HTMLInputElement, TermsCheckboxProps>(function TermsCheckbox({ document, error, ...input }, ref) {
  const id = useId();
  if (TERMS[document].draft) return null;
  return (
    <div>
      <div className="flex min-h-11 items-center gap-3 text-sm">
        <input
          {...input}
          ref={ref}
          id={id}
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-current"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <label htmlFor={id}>
          J&apos;accepte les{" "}
          <Link href={LINK[document].href} target="_blank" className="font-medium underline underline-offset-2 hover:decoration-2">
            {LINK[document].label}
          </Link>
        </label>
      </div>
      {error ? <p id={`${id}-error`} role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
});
