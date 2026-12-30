/**
 * FACTELEC-1 — client HTTP Super PDP, contre des réponses au format de leur référence OpenAPI 1.45.0.beta. Aucun
 * appel réseau : `fetch` est injecté.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { transmissionState } from "../src/domains/invoice/facturx/transmission-state";
import { createSuperPdpClient } from "../src/lib/einvoicing/superpdp-client";

interface Call {
  method: string;
  url: URL;
  headers: Headers;
  body: unknown;
}

function client(...replies: Array<{ status?: number; json?: unknown; text?: string } | Error>) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ method: init.method ?? "GET", url: new URL(url), headers: new Headers(init.headers), body: init.body });
    const reply = replies[calls.length - 1];
    if (!reply) throw new Error(`appel inattendu : ${String(url)}`);
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.json), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { api: createSuperPdpClient({ accessToken: async () => "jeton-test", fetchImpl }), calls };
}

const pdf = new TextEncoder().encode("%PDF-1.7 test");
const invoiceRow = (id: number, externalId?: string) => ({ id, company_id: 1, created_at: "2026-12-30T10:00:00Z", direction: "out", external_id: externalId });

test("annuaire : seules les adresses françaises actives sont rendues, sans préfixe ni jeton envoyé", async () => {
  const { api, calls } = client({
    json: {
      data: [
        { company: {}, identifier: "0225:552100554", is_active: true },
        { company: {}, identifier: "0225:552100554_ANCIEN", is_active: false },
        { company: {}, identifier: "0208:0123456789", is_active: true },
      ],
    },
  });
  assert.deepEqual(await api.directoryAddresses("552100554"), ["552100554"]);
  assert.equal(calls[0]!.url.href, "https://api.superpdp.tech/v1.beta/french_directory/entries?number=552100554");
  assert.equal(calls[0]!.headers.get("authorization"), null);
});

test("annuaire en panne : erreur, jamais « client introuvable »", async () => {
  await assert.rejects(client({ status: 500, json: {} }).api.directoryAddresses("552100554"));
  await assert.rejects(client({ text: "<html>" }).api.directoryAddresses("552100554"));
});

test("contrôle : facture valide sans message ; facture invalide avec les règles en échec, sans doublon", async () => {
  assert.deepEqual(await client({ json: { data: [{ is_valid: true, subreports: [] }] } }).api.validate(pdf), []);
  const failures = [{ message: "BR-FR-08/BT-23 :\n   cadre absent" }, { message: "BR-FR-08/BT-23 : cadre absent" }];
  assert.deepEqual(await client({ json: { data: [{ is_valid: false, subreports: [{ failures }] }] } }).api.validate(pdf), ["BR-FR-08/BT-23 : cadre absent"]);
});

test("contrôle : une facture invalide sans détail n'est jamais prise pour valide", async () => {
  assert.equal((await client({ json: { data: [{ is_valid: false, subreports: [] }] } }).api.validate(pdf)).length, 1);
  await assert.rejects(client({ json: { data: [] } }).api.validate(pdf));
});

test("dépôt : PDF brut, identifiant Annona, règle B2B et jeton", async () => {
  const { api, calls } = client({ json: invoiceRow(77, "inv_42") });
  assert.deepEqual(await api.submit({ externalId: "inv_42", pdf }), { outcome: "accepted", submissionId: "77" });
  const [call] = calls;
  assert.equal(call!.method, "POST");
  assert.equal(call!.url.pathname, "/v1.beta/invoices");
  assert.deepEqual(Object.fromEntries(call!.url.searchParams), { external_id: "inv_42", processing_rule: "B2B" });
  assert.equal(call!.headers.get("content-type"), "application/pdf");
  assert.equal(call!.headers.get("authorization"), "Bearer jeton-test");
});

test("dépôt refusé (4xx) : le message de la plateforme est rendu", async () => {
  const { api } = client({ status: 400, json: { http_status_code: 400, message: "pre-check: receiver address does not exist" } });
  assert.deepEqual(await api.submit({ externalId: "inv_42", pdf }), { outcome: "refused", message: "pre-check: receiver address does not exist" });
});

test("dépôt au résultat inconnu : coupure, 5xx, limite de débit ou réponse illisible", async () => {
  for (const reply of [new Error("coupure"), { status: 500, json: {} }, { status: 503, text: "" }, { status: 429, json: {} }, { status: 408, json: {} }, { text: "<html>" }]) {
    assert.deepEqual(await client(reply).api.submit({ externalId: "inv_42", pdf }), { outcome: "uncertain" });
  }
});

test("recherche d'un dépôt : toutes les pages des factures émises sont lues", async () => {
  const { api, calls } = client(
    { json: { data: [invoiceRow(90, "inv_90"), invoiceRow(80)], count: 3, has_before: true, has_after: false } },
    { json: { data: [invoiceRow(77, "inv_42")], count: 3, has_before: false, has_after: true } }
  );
  assert.equal(await api.findSubmission("inv_42"), "77");
  assert.equal(calls[0]!.url.searchParams.get("direction"), "out");
  assert.equal(calls[1]!.url.searchParams.get("ending_before_id"), "80");
});

test("recherche d'un dépôt absent : null après la dernière page, erreur si la plateforme ne répond pas", async () => {
  assert.equal(await client({ json: { data: [], count: 0, has_before: false, has_after: false } }).api.findSubmission("inv_42"), null);
  await assert.rejects(client({ status: 500, json: {} }).api.findSubmission("inv_42"));
});

test("événements : suite après le dernier connu, avec le motif du refus", async () => {
  const { api, calls } = client({
    json: { data: [{ id: 12, invoice_id: 77, status_code: "fr:210", status_text: "Refusée", created_at: "2026-12-30T10:00:00Z", data: { reason: "Prix erroné" } }], has_after: true },
  });
  assert.deepEqual(await api.events("11"), {
    events: [{ id: "12", submissionId: "77", code: "fr:210", reason: "Prix erroné", createdAt: new Date("2026-12-30T10:00:00Z") }],
    hasMore: true,
  });
  assert.equal(calls[0]!.url.searchParams.get("starting_after_id"), "11");
});

test("état affiché : le dernier événement parlant l'emporte, les événements techniques sont ignorés", () => {
  assert.equal(transmissionState([]), "SENT");
  assert.equal(transmissionState(["api:uploaded"]), "SENT");
  assert.equal(transmissionState(["api:uploaded", "fr:200", "ppf:flow-1-ack"]), "DEPOSITED");
  assert.equal(transmissionState(["fr:200", "fr:201", "fr:202", "fr:203"]), "DELIVERED");
  assert.equal(transmissionState(["fr:203", "fr:205"]), "ACCEPTED");
  assert.equal(transmissionState(["fr:203", "fr:207"]), "DISPUTED");
  assert.equal(transmissionState(["fr:203", "fr:210"]), "REFUSED");
  assert.equal(transmissionState(["fr:200", "fr:213"]), "REJECTED");
  assert.equal(transmissionState(["api:uploaded", "api:invalid"]), "REJECTED");
  assert.equal(transmissionState(["fr:205", "fr:212"]), "PAID");
  assert.equal(transmissionState(["fr:200", "code:inconnu"]), "DEPOSITED");
});
