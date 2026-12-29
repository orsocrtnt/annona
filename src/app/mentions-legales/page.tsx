import type { Metadata } from "next";
import { APP_NAME } from "@/lib/constants";
import { LEGAL_EDITOR } from "@/features/legal/legal-identity";
import { MentionsLegales } from "@/features/legal/mentions-legales";

export const metadata: Metadata = {
  title: `Mentions légales — ${APP_NAME}`,
  description: `Éditeur et hébergeurs du site Annona${LEGAL_EDITOR.phone ? "" : " (version provisoire, en cours de validation)"}.`,
};

export default function MentionsLegalesPage() {
  return <MentionsLegales />;
}
