import { NextResponse } from "next/server";
import { sendContactAlert, verifyResendSignature } from "@/lib/email/contact-alert";
import { createMemoryRateLimiter } from "@/lib/security/memory-rate-limit";

export const runtime = "nodejs";

const MAX_PAYLOAD_LENGTH = 256_000;
// L'offre gratuite de Resend compte 100 e-mails par jour, invitations comprises : une rafale ne doit pas l'épuiser.
const limiter = createMemoryRateLimiter({ limit: 20, windowMs: 60 * 60_000 });

/**
 * CONTACT-ALERTE : webhook Resend `inbox.email.received`. Chemin exempté du contrôle d'origine (`origin-check.ts`) :
 * la signature est vérifiée sur le corps brut. Échec d'envoi → 500, Resend réessaie avec la même clé.
 */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Webhook non configuré." }, { status: 503 });
  const payload = await request.text();
  const headers = {
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
  };
  if (payload.length > MAX_PAYLOAD_LENGTH || !verifyResendSignature(payload, headers, secret)) {
    return NextResponse.json({ error: "Signature invalide." }, { status: 400 });
  }
  if (!limiter.allow("contact", Date.now())) return NextResponse.json({ received: true, outcome: "limited" });
  try {
    return NextResponse.json({ received: true, outcome: await sendContactAlert(JSON.parse(payload)) });
  } catch (error) {
    // Ni expéditeur ni objet dans les journaux.
    console.error("[Alerte contact]", headers.id, error instanceof Error ? error.message : "UNKNOWN");
    return NextResponse.json({ error: "Alerte non envoyée." }, { status: 500 });
  }
}
