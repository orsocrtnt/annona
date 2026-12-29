import type { ReactNode } from "react";
import Link from "next/link";
import { formatTrialDay } from "@/domains/company/trial";
import type { TermsInfo } from "@/domains/legal/terms";
import { APP_NAME } from "@/lib/constants";

/**
 * Gabarit des pages légales publiques (LEGAL-LIENS). Version provisoire décidée par le propriétaire le
 * 29 octobre 2026 : seuls les faits connus du dépôt (`docs/legal/J5_AUDIT_FACTUEL_DEV.md`, section 12) sont
 * affichés, sous un bandeau « provisoire » tant qu'un élément manque (`provisional`). Ne jamais compléter
 * un champ inconnu (téléphone, durées) par une hypothèse. CGU et CGV (CGU-1) : même gabarit, mention « projet ».
 */
export const LEGAL_UPDATED_AT = "29 décembre 2026";

const FOOTER_LINK =
  "hover:text-foreground hover:underline hover:underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center";

/** Gabarit public minimal : nom de l'application, contenu, liens légaux et connexion. */
function LegalShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-6">
          <Link href="/" className="font-bold tracking-tight">{APP_NAME}</Link>
          <Link href="/login" className="text-sm font-semibold hover:underline hover:underline-offset-4">Se connecter</Link>
        </div>
      </header>
      {children}
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-x-5 gap-y-3 px-5 py-8 text-sm font-semibold text-muted-foreground sm:px-6">
          <Link href="/mentions-legales" className={FOOTER_LINK}>Mentions légales</Link>
          <Link href="/confidentialite" className={FOOTER_LINK}>Confidentialité</Link>
          <Link href="/cgu" className={FOOTER_LINK}>Conditions d&apos;utilisation</Link>
          <Link href="/cgv" className={FOOTER_LINK}>Conditions de vente</Link>
        </div>
      </footer>
    </div>
  );
}

export function LegalDocument({
  title,
  intro,
  terms,
  provisional = false,
  children,
}: {
  title: string;
  intro: string;
  /** CGU ou CGV : projet tant que la relecture n'est pas faite, version datée ensuite (`domains/legal/terms.ts`). */
  terms?: TermsInfo;
  /** Autres pages : un élément est encore « en cours ». */
  provisional?: boolean;
  children: ReactNode;
}) {
  return (
    <LegalShell>
      <main id="main-content" tabIndex={-1} className="pb-20 focus:outline-none">
        <article className="mx-auto max-w-3xl px-5 pt-14 sm:px-6 sm:pt-20">
          <h1 className="text-balance text-4xl font-bold tracking-[-0.04em] text-[#172334] dark:text-foreground sm:text-5xl">
            {title}
          </h1>
          <p className="mt-5 text-base leading-7 text-[#617080] dark:text-text-secondary">{intro}</p>
          {terms && !terms.draft ? (
            <p data-legal-status="en-vigueur" className="mt-6 text-sm font-semibold">
              Version en vigueur depuis le {formatTrialDay(terms.version)}.
            </p>
          ) : !terms && !provisional ? (
            <p data-legal-status="a-jour" className="mt-6 text-sm font-semibold">
              Mise à jour : {LEGAL_UPDATED_AT}.
            </p>
          ) : (
            <p
              role="note"
              data-legal-status="provisoire"
              className="mt-6 rounded-xl border border-[#ecd9b4] bg-[#fdf4e4] px-4 py-3 text-sm leading-6 text-[#6b4e16] dark:border-border dark:bg-secondary dark:text-warning"
            >
              <strong>Version provisoire, en cours de vérification.</strong>{" "}
              {terms
                ? "Ce projet n'est pas encore applicable : la version définitive sera publiée ici avant l'ouverture commerciale."
                : "Ce texte ne reprend que les informations déjà établies. Les éléments marqués « en cours » seront complétés avant l'ouverture commerciale."}{" "}
              Mise à jour : {LEGAL_UPDATED_AT}.
            </p>
          )}
          <div className="mt-10 space-y-10">{children}</div>
          <p className="mt-12 border-t border-border pt-6 text-sm text-muted-foreground">
            Une question sur ces informations ? Écrivez à l&apos;éditeur, à l&apos;adresse indiquée dans les{" "}
            <Link href="/mentions-legales" className="font-semibold text-brand underline underline-offset-4">
              mentions légales
            </Link>
            .
          </p>
        </article>
      </main>
    </LegalShell>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="text-xl font-bold tracking-tight text-[#172334] dark:text-foreground">{title}</h2>
      <div className="mt-3 space-y-3 text-base leading-7 text-[#3f4f60] dark:text-text-secondary">{children}</div>
    </section>
  );
}

export function LegalList({ items }: { items: readonly ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

export function LegalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-brand underline underline-offset-4">
      {children}
    </Link>
  );
}

export function LegalEmail({ address }: { address: string }) {
  return (
    <a href={`mailto:${address}`} className="font-semibold text-brand underline underline-offset-4">
      {address}
    </a>
  );
}

export function LegalFacts({ rows }: { rows: ReadonlyArray<readonly [label: string, value: ReactNode]> }) {
  return (
    <dl className="divide-y divide-border rounded-xl border border-border bg-card/70">
      {rows.map(([label, value]) => (
        <div key={label} className="grid gap-1 px-4 py-3 sm:grid-cols-[13rem_1fr] sm:gap-4">
          <dt className="font-semibold text-[#243447] dark:text-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
