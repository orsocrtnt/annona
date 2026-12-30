import type { ApprovedPlatform, PlatformSubmission } from "../../src/domains/invoice/facturx/approved-platform";

/** Fausse plateforme agréée, en mémoire : annuaire, contrôle et dépôt, avec pannes programmables (FACTELEC-1). */
export function fakeApprovedPlatform(
  options: {
    /** Annuaire : SIREN → adresses actives. */
    directory?: Record<string, string[]>;
    /** Messages rendus par le contrôle officiel (vide = facture valide). */
    failures?: string[];
    down?: "directory" | "validate" | "submit" | "find";
    /** Le dépôt aboutit côté plateforme mais la réponse se perd. */
    loseSubmitResponse?: boolean;
    refuse?: string;
  } = {}
) {
  const deposits: Array<{ externalId: string; pdf: Uint8Array; submissionId: string }> = [];
  const calls: string[] = [];
  const step = (name: "directory" | "validate" | "submit" | "find") => {
    calls.push(name);
    if (options.down === name) throw new Error(`PLATFORM_DOWN_${name}`);
  };
  const platform: ApprovedPlatform = {
    async directoryAddresses(siren) {
      step("directory");
      return options.directory?.[siren] ?? [];
    },
    async validate() {
      step("validate");
      return options.failures ?? [];
    },
    async submit({ externalId, pdf }): Promise<PlatformSubmission> {
      step("submit");
      if (options.refuse) return { outcome: "refused", message: options.refuse };
      const submissionId = String(deposits.length + 1);
      deposits.push({ externalId, pdf, submissionId });
      return options.loseSubmitResponse ? { outcome: "uncertain" } : { outcome: "accepted", submissionId };
    },
    async findSubmission(externalId) {
      step("find");
      return deposits.find((deposit) => deposit.externalId === externalId)?.submissionId ?? null;
    },
    async events() {
      return { events: [], hasMore: false };
    },
  };
  return { platform, deposits, calls };
}
