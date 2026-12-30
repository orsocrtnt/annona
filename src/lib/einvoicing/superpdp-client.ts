/**
 * FACTELEC-1 — client HTTP de la plateforme agréée Super PDP (API v1.beta, référence publique
 * https://api.superpdp.tech/openapi/superpdp.json). Le bac à sable et la production partagent la même adresse : c'est
 * le compte relié au jeton qui fait la différence.
 */
import { z } from "zod";
import type { ApprovedPlatform } from "@/domains/invoice/facturx/approved-platform";

const BASE_URL = "https://api.superpdp.tech";
const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 1000;
const DIRECTORY_PREFIX = "0225:";

const directorySchema = z.object({ data: z.array(z.object({ identifier: z.string(), is_active: z.boolean() })) });
const validationSchema = z.object({
  data: z
    .array(
      z.object({
        is_valid: z.boolean(),
        error: z.string().nullish(),
        subreports: z.array(z.object({ failures: z.array(z.object({ message: z.string() })).nullish() })).nullish(),
      })
    )
    .min(1),
});
const invoiceSchema = z.object({ id: z.number().int(), external_id: z.string().nullish() });
const invoiceListSchema = z.object({ data: z.array(invoiceSchema), has_before: z.boolean() });
const eventListSchema = z.object({
  data: z.array(
    z.object({
      id: z.number().int(),
      invoice_id: z.number().int(),
      status_code: z.string(),
      created_at: z.string(),
      data: z.object({ reason: z.string().nullish() }).nullish(),
    })
  ),
  has_after: z.boolean(),
});
const errorSchema = z.object({ message: z.string() });

export interface SuperPdpClientOptions {
  /** Jeton OAuth du compte de l'entreprise, renouvelé par l'appelant. */
  accessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

export function createSuperPdpClient({ accessToken, fetchImpl = fetch }: SuperPdpClientOptions): ApprovedPlatform {
  const url = (path: string, query: Record<string, string> = {}) => {
    const target = new URL(path, BASE_URL);
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
    return target;
  };
  const authorization = async () => ({ Authorization: `Bearer ${await accessToken()}` });

  async function read<T>(schema: z.ZodType<T>, target: URL, init: RequestInit = {}): Promise<T> {
    const response = await fetchImpl(target, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`SUPERPDP_HTTP_${response.status}`);
    return schema.parse(await response.json());
  }

  return {
    // Annuaire et contrôle sont publics : aucun jeton n'y est envoyé.
    async directoryAddresses(siren) {
      const { data } = await read(directorySchema, url("/v1.beta/french_directory/entries", { number: siren }));
      return data
        .filter((entry) => entry.is_active && entry.identifier.startsWith(DIRECTORY_PREFIX))
        .map((entry) => entry.identifier.slice(DIRECTORY_PREFIX.length));
    },

    async validate(pdf) {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), "facture.pdf");
      const { data } = await read(validationSchema, url("/v1.beta/validation_reports"), { method: "POST", body: form });
      const invalid = data.filter((report) => !report.is_valid);
      if (invalid.length === 0) return [];
      const messages = invalid
        .flatMap((report) => [report.error, ...(report.subreports ?? []).flatMap((part) => (part.failures ?? []).map((failure) => failure.message))])
        .map((message) => message?.replace(/\s+/g, " ").trim())
        .filter((message): message is string => Boolean(message));
      return messages.length ? [...new Set(messages)] : ["Facture refusée par le contrôle officiel, sans détail."];
    },

    async submit({ externalId, pdf }) {
      try {
        const response = await fetchImpl(url("/v1.beta/invoices", { external_id: externalId, processing_rule: "B2B" }), {
          method: "POST",
          headers: { ...(await authorization()), "Content-Type": "application/pdf" },
          body: new Uint8Array(pdf),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return { outcome: "accepted", submissionId: String(invoiceSchema.parse(await response.json()).id) };
        // Délai dépassé et limite de débit : rien ne dit que la facture a été écartée.
        if (response.status >= 500 || response.status === 408 || response.status === 429) return { outcome: "uncertain" };
        const error = errorSchema.safeParse(await response.json().catch(() => null));
        return { outcome: "refused", message: error.success ? error.data.message : `Refus de la plateforme (code ${response.status}).` };
      } catch {
        return { outcome: "uncertain" };
      }
    },

    // L'API ne filtre pas par external_id : les factures émises sont relues de la plus récente à la plus ancienne.
    async findSubmission(externalId) {
      let before: string | null = null;
      for (;;) {
        const query: Record<string, string> = { direction: "out", order: "desc", limit: String(PAGE_SIZE), ...(before ? { ending_before_id: before } : {}) };
        const page: z.infer<typeof invoiceListSchema> = await read(invoiceListSchema, url("/v1.beta/invoices", query), { headers: await authorization() });
        const found = page.data.find((invoice) => invoice.external_id === externalId);
        if (found) return String(found.id);
        const last = page.data.at(-1);
        if (!page.has_before || !last) return null;
        before = String(last.id);
      }
    },

    async events(afterId) {
      const query: Record<string, string> = { limit: String(PAGE_SIZE), ...(afterId ? { starting_after_id: afterId } : {}) };
      const page = await read(eventListSchema, url("/v1.beta/invoice_events", query), { headers: await authorization() });
      return {
        events: page.data.map((event) => ({
          id: String(event.id),
          submissionId: String(event.invoice_id),
          code: event.status_code,
          reason: event.data?.reason ?? null,
          createdAt: new Date(event.created_at),
        })),
        hasMore: page.has_after,
      };
    },
  };
}
