import type { Prisma, PrismaClient } from "@prisma/client";
import { termsAcceptance, withTermsAcceptance, type Terms, type TermsDocument } from "@/domains/legal/terms";
import { updateSettingsWithClaim } from "@/lib/database/claimed-settings-update";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";

/** CGU-1 : enregistre l'acceptation (version, date, compte) dans les réglages et au journal. Rien tant que le texte est un projet. */
export async function recordTermsAcceptance(
  db: Pick<PrismaClient, "company" | "auditLog">,
  input: { companyId: string; userId: string; document: TermsDocument; now?: Date; terms?: Terms }
): Promise<void> {
  const { companyId, userId, document } = input;
  const acceptance = termsAcceptance(document, userId, input.now ?? new Date(), input.terms);
  if (!acceptance) return;
  const outcome = await updateSettingsWithClaim({
    load: () => db.company.findUnique({ where: { id: companyId }, select: { settings: true, updatedAt: true } }),
    save: async (settings, claim) =>
      (
        await db.company.updateMany({
          where: { id: companyId, updatedAt: claim.expected },
          data: { settings: settings as Prisma.InputJsonObject, updatedAt: claim.next },
        })
      ).count === 1,
    apply: (current) => withTermsAcceptance(current, acceptance),
  });
  if (outcome === "missing") throw new DomainRuleError(404, "Entreprise introuvable.", "COMPANY_NOT_FOUND");
  await db.auditLog.create({
    data: { companyId, actorId: userId, entityType: "Terms", entityId: document, action: "ACCEPTED", after: { version: acceptance.version, acceptedAt: acceptance.acceptedAt } },
  });
}
