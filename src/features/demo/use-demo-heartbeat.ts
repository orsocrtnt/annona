"use client";

import { useEffect } from "react";
import { DEMO_HEARTBEAT_MS } from "@/lib/demo/demo-constants";

/**
 * DEMO-1, comme TutelLiv : pendant une démo, signale chaque minute que l'onglet est ouvert et visible. Une démo sans
 * signe de vie depuis 30 min peut être reprise par un nouveau visiteur ; si le serveur répond que le prêt n'existe
 * plus (410), l'onglet part vers /demo au lieu d'afficher un espace qui n'est plus le sien.
 */
export function useDemoHeartbeat(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let left = false;
    const beat = () => {
      if (left || document.visibilityState !== "visible") return;
      fetch("/api/demo/heartbeat", { method: "POST", keepalive: true })
        .then((res) => {
          if (res.status !== 410 || left) return;
          left = true;
          window.location.assign("/demo");
        })
        .catch(() => {});
    };
    beat();
    const timer = window.setInterval(beat, DEMO_HEARTBEAT_MS);
    document.addEventListener("visibilitychange", beat);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
    };
  }, [active]);
}
