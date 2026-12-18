import type { Metadata } from "next";
import { VitrinePage } from "@/features/vitrine/vitrine-page";

export const metadata: Metadata = {
  title: { absolute: "Annona — commande et livraison entre professionnels" },
  description:
    "Vos clients professionnels commandent sur leur téléphone, vous produisez la quantité exacte et vos livreurs partent avec une tournée calculée. Essayez la démo sans compte.",
};

/**
 * VITRINE-1 : l'accueil est le site vitrine ; la démo (/demo) et la connexion (/login) sont sur le même site.
 * L'application mobile démarre toujours sur /login (MOBILE_START_PATH), elle ne passe pas par ici.
 */
export default function HomePage() {
  return <VitrinePage />;
}
