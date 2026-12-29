import type { Prisma, PrismaClient } from "@prisma/client";
import { TERMS, termsAcceptance, termsAccepted, withTermsAcceptance, type Terms, type TermsAcceptance, type TermsDocument } from "@/domains/legal/terms";
import { updateSettingsWithClaim } from "@/lib/database/claimed-settings-update";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";
import { acceptsTermsForCompany, type TermsSubject } from "@/lib/permissions/terms-access";

/** Enregistre l'acceptation (version, date, compte) dans les réglages et au journal. Rien tant que le texte est un projet. */
export async function recordTermsAcceptance(
  db: Pick<PrismaClient, "company" | "auditLog">,
  input: { companyId: string; userId: string; document: TermsDocument; now?: Date; terms?: Terms }
): Promise<TermsAcceptance | null> {
  const { companyId, userId, document } = input;
  const acceptance = termsAcceptance(document, userId, input.now ?? new Date(), input.terms);
  if (!acceptance) return null;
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
  return acceptance;
}

/**
 * CGU acceptées dans l'application par le gérant d'une entreprise déjà inscrite (décision d'Orso du 28 décembre 2026).
 * `version` est celle qu'il a sous les yeux : un onglet resté ouvert n'accepte pas un texte plus récent sans le lire.
 */
export async function acceptCompanyTerms(
  db: Pick<PrismaClient, "company" | "auditLog">,
  user: TermsSubject & { id: string; companyId: string },
  version: string,
  options: { now?: Date; terms?: Terms } = {}
): Promise<TermsAcceptance | null> {
  const terms = options.terms ?? TERMS;
  if (!acceptsTermsForCompany(user)) throw new DomainRuleError(403, "Seul le gérant accepte les conditions pour l'entreprise.", "TERMS_MANAGER_ONLY");
  if (version !== terms.cgu.version) {
    throw new DomainRuleError(409, "Les conditions viennent de changer. Rechargez la page pour lire la nouvelle version.", "TERMS_VERSION_CHANGED");
  }
  // Déjà fait (second onglet, autre gérant) : la première preuve reste.
  if (termsAccepted("cgu", user.company?.settings, terms)) return null;
  return recordTermsAcceptance(db, { companyId: user.companyId, userId: user.id, document: "cgu", now: options.now, terms });
}
