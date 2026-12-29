"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TERMS, lastAcceptance } from "@/domains/legal/terms";
import { TermsCheckbox } from "@/features/legal/terms-checkbox";
import { useAuthStore } from "@/stores/auth.store";

const NETWORK_ERROR = "Enregistrement impossible. Vérifiez votre réseau puis réessayez.";

/** Réseau coupé : `fetch` échoue avec un message anglais du navigateur, jamais montré. */
const send = (url: string, init: RequestInit) => fetch(url, init).catch(() => { throw new Error(NETWORK_ERROR); });

async function accept(): Promise<void> {
  const response = await send("/api/company/terms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: TERMS.cgu.version, acceptTerms: true }),
  });
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) throw new Error(body?.error ?? NETWORK_ERROR);
  // Session relue : c'est elle qui dit que les conditions sont acceptées.
  const session = await send("/api/auth/session", { cache: "no-store" });
  const fresh = session.ok ? await session.json() : null;
  if (!fresh?.user) throw new Error(NETWORK_ERROR);
  useAuthStore.getState().setUser(fresh.user);
}

/** CGU-1 : écran affiché au gérant d'une entreprise déjà inscrite, à la place des pages, tant que les CGU ne sont pas acceptées. */
export function TermsGate() {
  const company = useAuthStore((state) => state.user?.company);
  const [checked, setChecked] = useState(false);
  const [missing, setMissing] = useState(false);
  const save = useMutation({ mutationFn: accept });
  const changed = lastAcceptance("cgu", company?.settings) !== null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (checked) save.mutate();
    else setMissing(true);
  };

  return (
    <section data-testid="terms-gate" aria-labelledby="terms-gate-title" className="mx-auto max-w-xl rounded-xl border bg-card p-6 sm:p-8">
      <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-muted">
        <FileText className="h-5 w-5" aria-hidden />
      </span>
      <h1 id="terms-gate-title" className="mt-4 text-xl font-semibold">Avant de continuer</h1>
      <div className="mt-2 space-y-2 text-sm text-muted-foreground">
        <p>
          {changed ? "Les conditions générales d'utilisation d'Annona ont changé." : "Annona a maintenant des conditions générales d'utilisation."}{" "}
          Lisez-les, puis acceptez-les pour {company?.name ?? "votre entreprise"}.
        </p>
        <p>Rien ne change pour vos employés et vos clients.</p>
      </div>
      <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
        <TermsCheckbox
          document="cgu"
          checked={checked}
          error={missing ? "Cochez la case pour continuer." : undefined}
          onChange={(event) => {
            setChecked(event.target.checked);
            setMissing(false);
          }}
        />
        {save.error ? (
          <Alert variant="destructive">
            <AlertDescription>{save.error.message}</AlertDescription>
          </Alert>
        ) : null}
        <Button type="submit" className="w-full sm:w-auto" loading={save.isPending}>Continuer</Button>
      </form>
      <p className="mt-6 border-t pt-4 text-sm text-muted-foreground">
        Vous ne voulez pas les accepter ?{" "}
        <Link href="/settings/subscription" className="font-medium text-foreground underline underline-offset-2">
          Votre abonnement et la copie de vos données
        </Link>{" "}
        restent accessibles.
      </p>
    </section>
  );
}
