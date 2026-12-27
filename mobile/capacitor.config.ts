import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Shell Capacitor generico ELEFIX (product-agnostic).
 *
 * Carica il sito hostato dell'istanza via `server.url`: NON contiene codice di
 * prodotto. Cambia solo la config per-istanza, passata via variabili d'ambiente
 * al momento del build (in CI le riempie ELEFIX dagli input del dispatch):
 *
 *   - APP_ID    applicationId Android (= ANDROID_APP_ID iniettata da ELEFIX),
 *               es. it.elefix.getinvolved.<slug>. Immutabile, identità dell'app.
 *   - APP_NAME  nome mostrato sotto l'icona (branding del tenant).
 *   - SITE_URL  URL pubblica dell'istanza (= SITE_URL iniettata da ELEFIX).
 *   - ANDROID_VERSION_CODE  versionCode di QUESTO build (passato dalla CI).
 *               Appeso alla User-Agent come `ElefixApp/<code>` così il web del
 *               prodotto conosce la versione installata e può proporre
 *               l'aggiornamento (gate versione, PIG §26.12) se ELEFIX ne ha
 *               pubblicata una più recente — `shared/src/elefixApp/GuscioGate.tsx`.
 *
 * Vedi ELEFIX docs/PRODUCT_INTEGRATION_GUIDE.md §26.
 */
const APP_ID = process.env.APP_ID || "it.elefix.getinvolved.dev";
const APP_NAME = process.env.APP_NAME || "GetInvolved";
const SITE_URL = process.env.SITE_URL || "https://getinvolved.example.com";
const APP_VERSION_CODE = process.env.ANDROID_VERSION_CODE || "0";

const config: CapacitorConfig = {
  appId: APP_ID,
  appName: APP_NAME,
  webDir: "www", // shell minimale; il contenuto vero è remoto (server.url)
  // Versione installata visibile al web (per il gate versione).
  appendUserAgent: `ElefixApp/${APP_VERSION_CODE}`,
  server: {
    url: SITE_URL,
    // true SOLO per puntare a un dev server http in LAN (es. http://192.168.x.x:3000)
    cleartext: false,
  },
  plugins: {
    FirebaseMessaging: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    // Splash nativo mentre la WebView carica il sito remoto (senza, l'avvio a
    // freddo è una schermata bianca finché la pagina non arriva — PIG §26.8).
    // `launchAutoHide: false` = lo nasconde il WEB quando è pronto
    // (`nascondiSplash`, chiamato da `GuscioGate`); il fallback
    // www/index.html lo nasconde se il server è irraggiungibile. Fondo cobalto
    // scuro brand (= fondo del pannello) + spinner bianco.
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: "#17171c",
      showSpinner: true,
      androidSpinnerStyle: "large",
      spinnerColor: "#ffffff",
      splashFullScreen: true,
      splashImmersive: false,
    },
  },
};

export default config;
