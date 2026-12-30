"use client";

import { useEffect } from "react";
import type { SitePage } from "@/lib/site-pages";

/** VITRINE-ADMIN : signale une page vue, sans cookie ni stockage sur l'appareil. */
export function VisitCounter({ page }: { page: SitePage }) {
  useEffect(() => {
    void fetch("/api/site/visit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ page }),
      credentials: "omit",
      keepalive: true,
    }).catch(() => undefined);
  }, [page]);
  return null;
}
