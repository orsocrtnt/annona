/**
 * LOT2-SUITES (PLA-02, lot 2, tableau des droits) : le super-administrateur crée un point de vente dans une
 * entreprise et lit le stock de ses points de vente depuis la fiche entreprise.
 *
 * Mêmes règles que l'administrateur (`shop.service.ts`) : tournée de l'entreprise, code responsable haché,
 * création journalisée dans l'entreprise. Les comptes de vente ne sont donnés qu'en nombre, sans nom ni adresse ;
 * leur création reste à l'administrateur (la plateforme ne crée pas de compte d'entreprise, ADMIN-1).
 */
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/services/prisma/client";
import { assertOption, hasOption } from "@/domains/company/plan";
import { createShop, listShops, type ShopDb, type ShopRow } from "@/domains/shop/shop.service";
import { DomainRuleError } from "@/lib/errors/domain-rule-error";
import type { CreateShopInput } from "@/lib/validations/shop";

export type CompanyShopsDb = ShopDb & Pick<PrismaClient, "company">;
const defaultDb = () => prisma as unknown as CompanyShopsDb;

export interface CompanyShop {
  id: string;
  name: string;
  address: string;
  postalCode: string | null;
  city: string | null;
  zoneName: string | null;
  active: boolean;
  sellerCount: number;
}

export interface CompanyShops {
  /** Option « points de vente » incluse dans l'offre de l'entreprise : sans elle, aucune création. */
  optionIncluded: boolean;
  shops: CompanyShop[];
  zones: Array<{ id: string; name: string; active: boolean }>;
}

function toCompanyShop(shop: ShopRow): CompanyShop {
  return {
    id: shop.id,
    name: shop.name,
    address: shop.address,
    postalCode: shop.postalCode,
    city: shop.city,
    zoneName: shop.zoneName,
    active: shop.active,
    sellerCount: shop.sellers.length,
  };
}

async function findCompany(companyId: string, db: CompanyShopsDb) {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { id: true, settings: true } });
  if (!company) throw new DomainRuleError(404, "Entreprise introuvable.", "COMPANY_NOT_FOUND");
  return company;
}

export async function getCompanyShops(companyId: string, db: CompanyShopsDb = defaultDb()): Promise<CompanyShops> {
  const company = await findCompany(companyId, db);
  const [shops, zones] = await Promise.all([
    listShops(companyId, db),
    db.deliveryZone.findMany({ where: { companyId }, select: { id: true, name: true, active: true } }),
  ]);
  return {
    optionIncluded: hasOption(company, "shops"),
    shops: shops.map(toCompanyShop),
    zones: zones.map(({ id, name, active }) => ({ id, name, active })).sort((a, b) => a.name.localeCompare(b.name, "fr")),
  };
}

export async function createCompanyShop(
  actor: { companyId: string; userId: string },
  input: CreateShopInput,
  db: CompanyShopsDb = defaultDb()
): Promise<CompanyShop> {
  assertOption(await findCompany(actor.companyId, db), "shops");
  return toCompanyShop(await createShop(actor, input, db));
}
