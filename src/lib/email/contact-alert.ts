import { createHmac, timingSafeEqual } from "node:crypto";
import { sendTransactionalEmail } from "./transactional-email";

/**
 * CONTACT-ALERTE : un message arrive dans la boîte `contact@annona.pro` (Resend › Inboxes) → une alerte part vers la
 * messagerie de l'équipe (`CONTACT_ALERT_RECIPIENT`). L'événement de Resend ne contient pas le corps du message : le
 * lire demanderait une clé « Full access » au compte Resend, trop large pour le site. L'alerte donne donc
 * l'expéditeur, l'objet et le nombre de pièces jointes ; le message se lit et se répond dans Resend.
 */
export const RESEND_INBOXES_URL = "https://resend.com/inboxes";
const TOLERANCE_SECONDS = 5 * 60;

type SignatureHeaders = { id: string | null; timestamp: string | null; signature: string | null };

/** Signature Svix des webhooks Resend : HMAC-SHA256 de `id.horodatage.corps brut`, à cinq minutes près. */
export function verifyResendSignature(payload: string, headers: SignatureHeaders, secret: string, now = new Date()): boolean {
  const { id, timestamp, signature } = headers;
  const key = Buffer.from(secret.trim().replace(/^whsec_/, ""), "base64");
  if (!id || !signature || !timestamp || !/^\d{1,12}$/.test(timestamp) || key.length === 0) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${payload}`).digest();
  // Plusieurs signatures possibles pendant un changement de secret.
  return signature.split(" ").some((part) => {
    if (!part.startsWith("v1,")) return false;
    const given = Buffer.from(part.slice(3), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Texte écrit par un inconnu : une seule ligne, et aucune adresse web que l'e-mail rendrait cliquable. */
function plain(value: unknown, max: number): string {
  return (typeof value === "string" ? value : "")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/https?:\/\//gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

type InboxEmailEvent = {
  type?: unknown;
  created_at?: unknown;
  data?: {
    email_id?: unknown;
    thread?: { folder?: unknown };
    email?: { direction?: unknown; from?: unknown; to?: unknown; subject?: unknown; attachments?: unknown };
  };
};

export type ContactAlertOutcome = "sent" | "ignored" | "disabled";

/** Une alerte par message reçu (même clé à chaque nouvel essai de Resend) ; rien pour un indésirable. */
export async function sendContactAlert(
  event: unknown,
  options: { env?: Record<string, string | undefined>; send?: typeof sendTransactionalEmail } = {}
): Promise<ContactAlertOutcome> {
  const env = options.env ?? process.env;
  const { type, created_at: createdAt, data } = (event ?? {}) as InboxEmailEvent;
  const email = data?.email;
  if (type !== "inbox.email.received" || typeof data?.email_id !== "string" || !email) return "ignored";
  if (email.direction === "outbound" || data.thread?.folder === "spam" || data.thread?.folder === "trash") return "ignored";

  const recipient = env.CONTACT_ALERT_RECIPIENT?.trim().toLowerCase();
  if (!recipient) return "disabled";
  // Une alerte envoyée à la boîte surveillée en déclencherait une autre, sans fin.
  const to = Array.isArray(email.to) ? email.to : [];
  if (to.some((address) => typeof address === "string" && address.toLowerCase().includes(recipient))) return "ignored";

  const sender = plain(email.from, 200) || "expéditeur inconnu";
  const subject = plain(email.subject, 150) || "(sans objet)";
  const attachments = Array.isArray(email.attachments) ? email.attachments.length : 0;
  const received = typeof createdAt === "string" ? new Date(createdAt) : null;
  const result = await (options.send ?? sendTransactionalEmail)(
    {
      to: recipient,
      subject: `Nouveau message sur contact@annona.pro : ${subject}`,
      text: [
        `De : ${sender}\nObjet : ${subject}\nPièces jointes : ${attachments || "aucune"}`,
        "Ne répondez pas à cette alerte : lisez le message et répondez depuis Resend, avec l'adresse d'Annona.",
        `Ouvrir la boîte Annona : ${RESEND_INBOXES_URL}`,
      ].join("\n\n"),
      idempotencyKey: `contact-alert:${data.email_id}`,
      replayWindowStart: received && !Number.isNaN(received.getTime()) ? received : null,
    },
    // Destinataire fixe, choisi par l'équipe : le mode `test`, qui protège les vrais clients, n'a pas à le remplacer.
    { env: env.EMAIL_DELIVERY_MODE === "test" ? { ...env, EMAIL_DELIVERY_MODE: "live" } : env }
  );
  return result.status === "sent" ? "sent" : "disabled";
}
