import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { sendContactAlert, verifyResendSignature } from "@/lib/email/contact-alert";
import { renderTextEmailHtml } from "@/lib/email/email-template";
import { isOriginCheckExempt } from "@/lib/security/origin-check";
import { POST } from "@/app/api/webhooks/inbound-email/route";

const KEY = Buffer.from("cle-de-test-contact-alerte");
const SECRET = `whsec_${KEY.toString("base64")}`;
const NOW = new Date("2026-12-30T10:00:00Z");
const sign = (payload: string, at = NOW, id = "msg_1") => {
  const timestamp = String(Math.floor(at.getTime() / 1000));
  return { id, timestamp, signature: `v1,${createHmac("sha256", KEY).update(`${id}.${timestamp}.${payload}`).digest("base64")}` };
};
const event = (email: Record<string, unknown> = {}, folder = "inbox") => ({
  type: "inbox.email.received",
  created_at: NOW.toISOString(),
  data: {
    email_id: "mail-1",
    thread: { folder },
    email: { direction: "inbound", from: "Client <client@example.com>", to: ["contact@annona.pro"], subject: "Bonjour", attachments: [{}], ...email },
  },
});
const ENV = { EMAIL_DELIVERY_MODE: "test", EMAIL_TEST_RECIPIENT: "recette@example.com", RESEND_API_KEY: "re_test", MAIL_FROM: "Annona <no-reply@mail.annona.pro>", CONTACT_ALERT_RECIPIENT: "Equipe@example.com" };

function recorder() {
  const calls: Array<{ input: Record<string, unknown>; env: Record<string, string | undefined> }> = [];
  const send = (async (input: Record<string, unknown>, options: { env: Record<string, string | undefined> }) => {
    calls.push({ input, env: options.env });
    return { status: options.env.EMAIL_DELIVERY_MODE === "disabled" ? "disabled" : "sent" };
  }) as never;
  return { calls, send };
}

test("signature Resend : valide, corps modifié, mauvais secret, trop ancienne, absente, double", () => {
  const good = sign("{}");
  assert.equal(verifyResendSignature("{}", good, SECRET, NOW), true);
  assert.equal(verifyResendSignature("{ }", good, SECRET, NOW), false);
  assert.equal(verifyResendSignature("{}", good, "whsec_YXV0cmU=", NOW), false);
  assert.equal(verifyResendSignature("{}", good, "whsec_", NOW), false);
  assert.equal(verifyResendSignature("{}", sign("{}", new Date(NOW.getTime() - 6 * 60_000)), SECRET, NOW), false);
  assert.equal(verifyResendSignature("{}", { ...good, signature: null }, SECRET, NOW), false);
  assert.equal(verifyResendSignature("{}", { ...good, signature: `v1,AAAA ${good.signature}` }, SECRET, NOW), true);
});

test("message reçu : une alerte au destinataire fixe, même en mode test, avec une clé stable", async () => {
  const { calls, send } = recorder();
  assert.equal(await sendContactAlert(event(), { env: ENV, send }), "sent");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.input.to, "equipe@example.com");
  assert.equal(calls[0]!.env.EMAIL_DELIVERY_MODE, "live");
  assert.equal(calls[0]!.input.idempotencyKey, "contact-alert:mail-1");
  assert.match(String(calls[0]!.input.text), /De : Client <client@example\.com>\nObjet : Bonjour\nPièces jointes : 1/);
});

test("indésirable, message envoyé, autre événement, boucle : aucune alerte ; envoi coupé ou sans destinataire : disabled", async () => {
  const { calls, send } = recorder();
  assert.equal(await sendContactAlert(event({}, "spam"), { env: ENV, send }), "ignored");
  assert.equal(await sendContactAlert(event({ direction: "outbound" }), { env: ENV, send }), "ignored");
  assert.equal(await sendContactAlert({ ...event(), type: "email.sent" }, { env: ENV, send }), "ignored");
  assert.equal(await sendContactAlert(null, { env: ENV, send }), "ignored");
  assert.equal(await sendContactAlert(event(), { env: { ...ENV, CONTACT_ALERT_RECIPIENT: "contact@annona.pro" }, send }), "ignored");
  assert.equal(await sendContactAlert(event(), { env: { ...ENV, CONTACT_ALERT_RECIPIENT: "" }, send }), "disabled");
  assert.equal(calls.length, 0);
  assert.equal(await sendContactAlert(event(), { env: { ...ENV, EMAIL_DELIVERY_MODE: "disabled" }, send }), "disabled");
});

test("objet et expéditeur piégés : ni lien cliquable, ni ligne ajoutée, un seul bouton vers Resend", async () => {
  const { calls, send } = recorder();
  await sendContactAlert(event({ subject: "Facture\r\nhttps://evil.test/a <b>", from: "Banque : HTTPS://evil.test" }), { env: ENV, send });
  const { subject, text } = calls[0]!.input as { subject: string; text: string };
  const html = renderTextEmailHtml({ subject, text, reply: "none" });
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(links.length > 0 && links.every((link) => link === "https://resend.com/inboxes"), links.join());
  assert.doesNotMatch(subject, /[\r\n]/);
  assert.match(html, /&lt;b&gt;/);
});

test("route : 503 sans secret, 400 sans signature valable, 200 pour un événement signé ignoré ; chemin exempté", async () => {
  const before = process.env.RESEND_WEBHOOK_SECRET;
  const post = (payload: string, headers: Record<string, string> = {}) =>
    POST(new Request("https://annona.test/api/webhooks/inbound-email", { method: "POST", body: payload, headers }));
  try {
    delete process.env.RESEND_WEBHOOK_SECRET;
    assert.equal((await post("{}")).status, 503);
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    assert.equal((await post("{}")).status, 400);
    const payload = JSON.stringify({ type: "inbox.created" });
    const s = sign(payload, new Date());
    const ok = await post(payload, { "svix-id": s.id, "svix-timestamp": s.timestamp, "svix-signature": s.signature });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).outcome, "ignored");
  } finally {
    if (before === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = before;
  }
  assert.equal(isOriginCheckExempt("/api/webhooks/inbound-email"), true);
});
