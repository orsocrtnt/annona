import { createAdminClient } from "@/services/supabase/admin";
import { POD_BUCKET } from "@/lib/storage/pod";
import { PRODUCT_PHOTO_BUCKET } from "@/lib/storage/product-photo";

const PAGE = 100;

/**
 * STRIPE-1 (ENF-04) : supprime les photos d'incident et de produits d'une entreprise partie (dossier `companyId/`
 * de chaque bucket). Le logo reste : il figure sur les factures gardées 10 ans. Rejouable sans risque.
 */
export async function deleteCompanyFiles(companyId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]+$/.test(companyId)) throw new Error("COMPANY_FILES_INVALID_ID");
  const { storage } = createAdminClient();
  const { data: buckets, error: bucketsError } = await storage.listBuckets();
  if (bucketsError) throw new Error(`COMPANY_FILES_BUCKETS: ${bucketsError.message}`);
  for (const name of [POD_BUCKET, PRODUCT_PHOTO_BUCKET]) {
    // Bucket créé au premier envoi : absent, il n'y a rien à supprimer.
    if (!buckets?.some((bucket) => bucket.name === name)) continue;
    const bucket = storage.from(name);
    for (;;) {
      const { data, error } = await bucket.list(companyId, { limit: PAGE });
      if (error) throw new Error(`COMPANY_FILES_LIST: ${error.message}`);
      if (!data?.length) break;
      const removed = await bucket.remove(data.map((file) => `${companyId}/${file.name}`));
      if (removed.error) throw new Error(`COMPANY_FILES_DELETE: ${removed.error.message}`);
      if (!removed.data?.length) throw new Error("COMPANY_FILES_DELETE: aucun fichier supprimé");
    }
  }
}
