"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { isNativeApp } from "@/lib/native/platform";

/**
 * VITRINE-3 et VITRINE-4 : flèche « ← Retour à l'accueil » vers la vitrine (/), en haut du choix des comptes de la
 * démo et de la page de connexion. Masquée dans l'application mobile, qui démarre sur la connexion et n'a pas de
 * vitrine (MOBILE_START_PATH).
 */
export function BackToHomeLink() {
  const [native, setNative] = useState(false);
  useEffect(() => setNative(isNativeApp()), []);
  if (native) return null;
  return (
    <Link
      href="/"
      className="-ml-2 mb-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-text-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Retour à l&apos;accueil
    </Link>
  );
}
