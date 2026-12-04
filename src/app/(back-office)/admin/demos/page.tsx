"use client";

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AdminDemoEnvironment } from "@/features/admin/api";
import { useAdminDemos, useResetAdminDemos } from "@/features/admin/hooks";
import { isInitialQueryLoading } from "@/lib/query/is-initial-loading";

const STATUS: Record<AdminDemoEnvironment["status"], { label: string; variant: "success" | "warning" | "brand" | "secondary" }> = {
  READY: { label: "Prête", variant: "success" },
  FREE: { label: "Libre, à remettre à neuf", variant: "secondary" },
  PREPARING: { label: "En préparation", variant: "warning" },
  IN_USE: { label: "Utilisée", variant: "brand" },
  IDLE: { label: "Onglet fermé", variant: "warning" },
};
const timeFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const formatTime = (value: string | null) => (value ? timeFormat.format(new Date(value)) : "—");

/**
 * DEMO-1 : suivi des démos par le super admin, comme sur TutelLiv. Une démo est remise à neuf dès que son visiteur se
 * déconnecte, chaque nuit, avec « Remettre à neuf » (une démo) ou avec « Tout déconnecter » (toutes).
 */
export default function AdminDemosPage() {
  const { data, isLoading, error } = useAdminDemos();
  const reset = useResetAdminDemos();
  /** `all` : « Tout déconnecter » ; un numéro : « Remettre à neuf » cette démo. */
  const [confirming, setConfirming] = useState<"all" | AdminDemoEnvironment | null>(null);
  const inUse = data?.filter((env) => env.status === "IN_USE").length ?? 0;
  const leased = data?.filter((env) => env.status === "IN_USE" || env.status === "IDLE").length ?? 0;

  async function disconnectAll() {
    try {
      const { disconnected } = await reset.mutateAsync(undefined);
      toast.success(
        disconnected === 0
          ? "Aucun visiteur n'était connecté. Les démos utilisées sont remises à neuf."
          : `${disconnected} visiteur${disconnected > 1 ? "s déconnectés" : " déconnecté"}. Les démos utilisées sont remises à neuf.`,
      );
      setConfirming(null);
    } catch {
      toast.error("Les démos n'ont pas pu être déconnectées. Réessayez.");
    }
  }

  async function resetOne(env: AdminDemoEnvironment) {
    try {
      await reset.mutateAsync(env.slot);
      toast.success(`Démo ${env.slot} en cours de remise à neuf.`);
      setConfirming(null);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "La démo n'a pas pu être remise à neuf. Réessayez.");
    }
  }

  const target = confirming && confirming !== "all" ? confirming : null;
  const targetLeased = target ? target.status === "IN_USE" || target.status === "IDLE" : false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Démos</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Une démo par visiteur. Elle est remise à neuf dès qu&apos;il se déconnecte, et peut être reprise par un autre
            visiteur après 30 min sans signe de vie (onglet fermé). « Remettre à neuf » efface ce qui a été saisi dans
            une démo ; « Tout déconnecter » le fait pour toutes.
          </p>
        </div>
        <Button type="button" variant="destructive" disabled={!data} onClick={() => setConfirming("all")}>
          Tout déconnecter
        </Button>
      </div>

      {isInitialQueryLoading(isLoading, data) ? <PageSkeleton /> : error || !data ? (
        <EmptyState icon={AlertTriangle} title="Démos indisponibles" description="Impossible de lire l'état des démos." />
      ) : (
        <>
          <p className="text-sm" role="status">
            {leased === 0
              ? `Les ${data.length} démos sont libres.`
              : `${inUse} démo${inUse > 1 ? "s utilisées" : " utilisée"} en ce moment sur ${data.length}${leased > inUse ? `, ${leased - inUse} onglet${leased - inUse > 1 ? "s fermés" : " fermé"}` : ""}.`}
          </p>
          <Table surface>
            <TableHeader>
              <TableRow>
                <TableHead>Démo</TableHead>
                <TableHead>État</TableHead>
                <TableHead>Ouverte à</TableHead>
                <TableHead>Dernier signe de vie</TableHead>
                <TableHead>Se ferme au plus tard à</TableHead>
                <TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((env) => (
                <TableRow key={env.slot} data-status={env.status}>
                  <TableCell className="font-medium">Démo {env.slot}</TableCell>
                  <TableCell><Badge variant={STATUS[env.status].variant}>{STATUS[env.status].label}</Badge></TableCell>
                  <TableCell>{formatTime(env.leasedAt)}</TableCell>
                  <TableCell>{formatTime(env.lastSeenAt)}</TableCell>
                  <TableCell>{formatTime(env.leaseExpiresAt)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={env.status === "PREPARING" || env.status === "READY" || reset.isPending}
                      onClick={() => setConfirming(env)}
                    >
                      Remettre à neuf
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}

      <Dialog open={confirming !== null} onOpenChange={(open) => { if (!reset.isPending && !open) setConfirming(null); }}>
        <DialogContent data-testid="demo-reset-dialog">
          <DialogHeader>
            <DialogTitle>{target ? `Remettre à neuf la démo ${target.slot} ?` : "Déconnecter toutes les démos ?"}</DialogTitle>
            <DialogDescription>
              {target
                ? targetLeased
                  ? "Son visiteur sera renvoyé à la page de démo et ce qu'il a saisi sera effacé."
                  : "Ce qui a été saisi dans cette démo sera effacé."
                : leased === 0
                  ? "Aucun visiteur n'est connecté pour le moment. Les démos utilisées seront remises à neuf."
                  : `${leased} visiteur${leased > 1 ? "s seront renvoyés" : " sera renvoyé"} à la page de démo et ce qu'${leased > 1 ? "ils ont" : "il a"} saisi sera effacé.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={reset.isPending} onClick={() => setConfirming(null)}>Annuler</Button>
            {target ? (
              <Button type="button" variant="destructive" loading={reset.isPending} onClick={() => resetOne(target)}>Remettre à neuf</Button>
            ) : (
              <Button type="button" variant="destructive" loading={reset.isPending} onClick={disconnectAll}>Tout déconnecter</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
