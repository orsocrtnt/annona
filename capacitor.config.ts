import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CapacitorConfig } from "@capacitor/cli";
// Chemin relatif : la CLI Capacitor ne connaît pas l'alias `@/`.
import { MOBILE_APP_ID, MOBILE_APP_NAME, MOBILE_START_PATH, mobileFallbackPage, resolveMobileServer } from "./src/lib/native/app-config";

/**
 * MOBILE-1 — application hébergée : l'application charge le site Annona (`CAPACITOR_SERVER_URL`,
 * par défaut http://localhost:3000 pour les essais) ; `mobile/www` ne contient que la page
 * « hors connexion » affichée quand le site ne répond pas. Voir docs/MOBILE.md.
 */
const server = resolveMobileServer(process.env.CAPACITOR_SERVER_URL);
const webDir = "mobile/www";

// La page de repli doit connaître l'adresse à réessayer : écrite dedans, pour suivre chaque `cap sync`.
// Aussi sous le nom de la page de départ : sur iPhone, Capacitor ferme l'application au démarrage si `appStartPath`
// n'existe pas dans `webDir`, même quand la page vient du site.
const fallbackPage = mobileFallbackPage(readFileSync(join(__dirname, "mobile/fallback.html"), "utf8"), server);
for (const folder of ["", MOBILE_START_PATH]) {
  mkdirSync(join(__dirname, webDir, folder), { recursive: true });
  writeFileSync(join(__dirname, webDir, folder, "index.html"), fallbackPage);
}

const config: CapacitorConfig = {
  appId: MOBILE_APP_ID,
  appName: MOBILE_APP_NAME,
  webDir,
  server: {
    url: server.url,
    appStartPath: MOBILE_START_PATH,
    cleartext: server.cleartext,
    errorPath: "index.html",
  },
  ios: {
    contentInset: "never",
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    // Heure et batterie en foncé : l'application reste claire, même sur un téléphone en sombre (thème clair forcé dans styles.xml).
    SystemBars: { style: "LIGHT" },
    StatusBar: { style: "LIGHT" },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    SplashScreen: {
      launchShowDuration: 800,
      backgroundColor: "#FFFFFF",
      showSpinner: false,
    },
  },
};

export default config;
