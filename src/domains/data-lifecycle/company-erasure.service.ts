/**
 * STRIPE-1 (ENF-04) — suppression des données d'une entreprise trois mois après la fin de son abonnement ou d'un essai
 * sans offre (CGU-1).
 *
 * Tout ce qui est en base part dans une seule transaction, qui revérifie d'abord que l'entreprise n'a pas repris
 * d'offre. Restent les factures et ce que leur PDF affiche (identité du fournisseur et du client, livraisons
 * figées, logo), gardés 10 ans. Les comptes Supabase et les photos sont hors de la base : la transaction note ce
 * qu'il en reste à retirer (`settings.dataErasure`), et chaque passage reprend jusqu'à ce qu'il ne reste rien.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { companyErasure, companyErasureEnabled, erasureSchedule, isDemoCompany, type CompanyErasure } from "@/domains/data-lifecycle/company-erasure";
import { erasureStateBlocker, type ErasureBlocker } from "@/domains/data-lifecycle/company-erasure-blocker";
import { announcedSchedule, erasureNoticeServed, queueErasureNotice } from "@/domains/data-lifecycle/company-erasure-notice.service";
import { INVOICE_ORDERS_ARGS, archivedDeliveriesEntry, invoiceDeliveries } from "@/domains/invoice/invoice-deliveries";
import { updateSettingsWithClaim } from "@/lib/database/claimed-settings-update";
import { NOT_DEMO_COMPANY } from "@/lib/demo/demo-constants";
import { deleteCompanyFiles } from "@/lib/storage/company-files";
import { createAdminClient } from "@/services/supabase/admin";

/** Tables vidées pour l'entreprise, dans l'ordre imposé par les clés étrangères (du détail vers le référentiel). */
export const ERASED_MODELS = [
  "supportTicketMessage", "supportTicket", "clientNotification", "driverLocation", "driverPushSubscription",
  "invoiceReminder", "operationJob", "auditLog",
  "stop", "round", "orderLine", "cakeOrder", "order", "recurringOrderLine", "recurringOrder",
  "shopDayClose", "shopStockLot", "shopPrice", "merchantPrice", "promotionMerchant", "promotion",
  "productSize", "product", "category", "slot", "deliveryZone",
] as const;
/** Gardées 10 ans avec les factures. */
export const KEPT_MODELS = ["invoice", "invoiceLine", "payment", "invoiceCounter"] as const;
/** Traitées à part : clients facturés réduits à leur identité de facturation, comptes supprimés. */
export const PARTLY_ERASED_MODELS = ["merchant", "user"] as const;

/** Réglages dont les factures gardées ont besoin (mentions légales, pied de page), l'offre terminée et les conditions acceptées (preuve). */
const KEPT_SETTINGS = ["billing", "einvoicing", "plan", "termsAccepted"] as const;

/** Aucune facture (essai surtout) : rien n'oblige à garder l'identité légale. Restent le nom et la preuve d'acceptation. */
const KEPT_WITHOUT_INVOICE = ["plan", "termsAccepted"] as const;
const IDENTITY_ERASED = {
  email: null, address: null, city: null, legalName: null, siren: null, siret: null, billingAddress: null, billingPostalCode: null, billingCity: null,
} satisfies Prisma.CompanyUpdateManyMutationInput;

const INVOICE_PAGE = 200;
const ERASURE_TIMEOUT_MS = 50_000;

const ERASURE_SELECT = { id: true, status: true, createdAt: true, timezone: true, settings: true } satisfies Prisma.CompanySelect;
type Tx = Prisma.TransactionClient;
type Deletable = { deleteMany(args: { where: { companyId: string } }): Promise<{ count: number }> };

/** Fige les livraisons de chaque facture avant la suppression des commandes. */
async function archiveDeliveries(tx: Tx, companyId: string): Promise<Prisma.AuditLogCreateManyInput[]> {
  const entries: Prisma.AuditLogCreateManyInput[] = [];
  for (let cursor: string | undefined; ; ) {
    const invoices = await tx.invoice.findMany({
      where: { companyId, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: "asc" },
      take: INVOICE_PAGE,
      select: { id: true, orders: INVOICE_ORDERS_ARGS },
    });
    for (const invoice of invoices) entries.push(archivedDeliveriesEntry(companyId, invoice.id, invoiceDeliveries(invoice.orders)));
    if (invoices.length < INVOICE_PAGE) return entries;
    cursor = invoices.at(-1)!.id;
  }
}

/** Écrit la trace de suppression ; `keep` : seuls réglages conservés (tous sinon). */
async function saveErasure(
  db: Pick<PrismaClient, "company">,
  companyId: string,
  erasure: CompanyErasure,
  first: { data?: Prisma.CompanyUpdateManyMutationInput; keep?: readonly string[] } = {}
) {
  await updateSettingsWithClaim({
    load: () => db.company.findUnique({ where: { id: companyId }, select: { settings: true, updatedAt: true } }),
    save: async (settings, claim) =>
      (
        await db.company.updateMany({
          where: { id: companyId, updatedAt: claim.expected },
          data: { ...first.data, settings: settings as Prisma.InputJsonObject, updatedAt: claim.next },
        })
      ).count === 1,
    apply: (current) => ({
      ...Object.fromEntries(Object.entries(current).filter(([key]) => !first.keep || first.keep.includes(key))),
      dataErasure: erasure,
    }),
  });
}

/** Supprime les données d'une entreprise arrivée à terme. `null` : rien à faire (offre reprise, avis manquant…). */
export async function eraseCompanyData(companyId: string, now: Date, db: PrismaClient = prisma): Promise<CompanyErasure | null> {
  return db.$transaction(
    async (tx) => {
      // Verrou : un paiement reçu au même instant attend, ou bien il est déjà lu ci-dessous.
      await tx.$queryRaw`SELECT id FROM "companies" WHERE id = ${companyId} FOR UPDATE`;
      const company = await tx.company.findUnique({ where: { id: companyId }, select: ERASURE_SELECT });
      if (!company || isDemoCompany(company) || companyErasure(company.settings)) return null;
      const due = erasureSchedule(company, now);
      if (!due || due.daysLeft > 0 || (await erasureStateBlocker(tx, company, due.reason, now))) return null;
      const { schedule } = await announcedSchedule(tx, company, due);
      if (schedule.daysLeft > 0 || !(await erasureNoticeServed(tx, company, schedule))) return null;

      const archived = await archiveDeliveries(tx, companyId);
      const accounts = await tx.user.findMany({ where: { companyId, role: { systemRole: { not: "SUPER_ADMIN" } } }, select: { id: true, authId: true } });
      const counts: Record<string, number> = {};
      for (const model of ERASED_MODELS) {
        counts[model] = (await (tx as unknown as Record<string, Deletable>)[model]!.deleteMany({ where: { companyId } })).count;
      }
      counts.user = (await tx.user.deleteMany({ where: { id: { in: accounts.map((account) => account.id) } } })).count;
      counts.merchant = (await tx.merchant.deleteMany({ where: { companyId, invoices: { none: {} } } })).count;
      // Client facturé : son identité et l'adresse e-mail portées par la facture restent, le reste part.
      await tx.$executeRaw`
        UPDATE "merchants" SET
          "billing_email" = COALESCE("billing_email", "contact_email"), "contact_email" = NULL, "contact_name" = NULL, "contact_phone" = NULL,
          "access_instructions" = NULL, "latitude" = NULL, "longitude" = NULL, "active" = false,
          "manager_code_hash" = NULL, "manager_code_failures" = 0, "manager_code_locked_until" = NULL, "updated_at" = now()
        WHERE "company_id" = ${companyId}`;

      if (archived.length) await tx.auditLog.createMany({ data: archived });
      await tx.auditLog.create({
        data: { companyId, entityType: "Company", entityId: companyId, action: "DATA_ERASED", after: { reason: schedule.reason, endedOn: schedule.endedOn, counts } },
      });

      const erasure: CompanyErasure = { erasedAt: now.toISOString(), authIds: accounts.map((account) => account.authId), filesPending: true };
      await saveErasure(tx, companyId, erasure, {
        data: { status: "INACTIVE", phone: null, depotLatitude: null, depotLongitude: null, ...(archived.length ? {} : IDENTITY_ERASED) },
        keep: archived.length ? KEPT_SETTINGS : KEPT_WITHOUT_INVOICE,
      });
      return erasure;
    },
    { maxWait: 10_000, timeout: ERASURE_TIMEOUT_MS }
  );
}

export interface ErasureExternals {
  deleteFiles(companyId: string): Promise<void>;
  deleteAccount(authId: string): Promise<void>;
}

const defaultExternals: ErasureExternals = {
  deleteFiles: deleteCompanyFiles,
  async deleteAccount(authId) {
    const { error } = await createAdminClient().auth.admin.deleteUser(authId);
    // Déjà supprimé : c'est le résultat voulu.
    if (error && error.status !== 404) throw new Error(`AUTH_DELETE: ${error.message}`);
  },
};

/** Retire ce qui reste hors de la base. Vrai quand il ne reste rien. */
export async function finishCompanyErasure(
  companyId: string,
  erasure: CompanyErasure,
  db: Pick<PrismaClient, "company"> = prisma,
  externals: ErasureExternals = defaultExternals
): Promise<boolean> {
  const authIds: string[] = [];
  for (const authId of erasure.authIds) await externals.deleteAccount(authId).catch(() => authIds.push(authId));
  const filesPending = erasure.filesPending && (await externals.deleteFiles(companyId).then(() => false, () => true));
  await saveErasure(db, companyId, { erasedAt: erasure.erasedAt, authIds, filesPending });
  return !authIds.length && !filesPending;
}

export interface ErasureRun {
  enabled: boolean;
  /** Avis mis en file. */
  notices: number;
  /** Entreprises arrivées à terme et pas encore supprimées, avant ce passage. */
  due: number;
  erased: number;
  blocked: Partial<Record<ErasureBlocker, number>>;
  failed: number;
  /** Entreprises supprimées dont un compte ou des photos restent à retirer. */
  leftovers: number;
}

/** Passage quotidien. Une seule suppression par passage : elle tient dans la durée de la fonction, la suivante part le lendemain. */
export async function runCompanyErasure(
  options: { now?: Date; db?: PrismaClient; externals?: ErasureExternals; enabled?: boolean } = {}
): Promise<{ run: ErasureRun; jobIds: string[] }> {
  const { now = new Date(), db = prisma, externals = defaultExternals, enabled = companyErasureEnabled() } = options;
  const run: ErasureRun = { enabled, notices: 0, due: 0, erased: 0, blocked: {}, failed: 0, leftovers: 0 };
  const jobIds: string[] = [];
  const finish = async (companyId: string, erasure: CompanyErasure) => {
    if (!(await finishCompanyErasure(companyId, erasure, db, externals).catch(() => false))) run.leftovers += 1;
  };

  for (const company of await db.company.findMany({ where: NOT_DEMO_COMPANY, select: ERASURE_SELECT, orderBy: { id: "asc" } })) {
    const erased = companyErasure(company.settings);
    if (erased) {
      if (erased.authIds.length || erased.filesPending) await finish(company.id, erased);
      continue;
    }
    const due = isDemoCompany(company) ? null : erasureSchedule(company, now);
    if (!due) continue;
    if (due.daysLeft === 0) run.due += 1;
    if (!enabled) continue;
    try {
      const state = await erasureStateBlocker(db, company, due.reason, now);
      const { schedule, announced } = await announcedSchedule(db, company, due);
      // Impayé, abonnement encore ouvert : le gérant est prévenu quand même. Tout autre blocage : aucune annonce.
      if (!state || (state === "SUBSCRIPTION_OPEN" && due.reason === "SUBSCRIPTION_ENDED")) jobIds.push(...(await queueErasureNotice(db, company, schedule, !state)));
      if (due.daysLeft > 0 || run.erased) continue;
      // Essai déjà prévenu, dans ses 30 jours : rien d'anormal à signaler.
      if (!state && schedule.daysLeft > 0 && announced) continue;
      const blocker = state ?? (schedule.daysLeft === 0 && (await erasureNoticeServed(db, company, schedule)) ? null : "NOTICE_MISSING");
      if (blocker) {
        run.blocked[blocker] = (run.blocked[blocker] ?? 0) + 1;
        continue;
      }
      const erasure = await eraseCompanyData(company.id, now, db);
      if (!erasure) continue;
      run.erased += 1;
      await finish(company.id, erasure);
    } catch {
      run.failed += 1;
    }
  }
  run.notices = jobIds.length;
  return { run, jobIds };
}
