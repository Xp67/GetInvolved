/**
 * Prepara il guscio per UNA istanza, scrivendo la config dai parametri.
 *
 * Gemello di `mobile/scripts/prepare-android.mjs`: il guscio è generico, tutto
 * ciò che cambia fra un cliente e l'altro passa da qui e da nessun'altra parte.
 *
 * Variabili lette (le riempie la CI dagli input che ELEFIX passa al dispatch):
 *   APP_ID              identificatore dell'app (= DESKTOP_APP_ID)
 *   APP_NAME            nome mostrato nel menu Start
 *   SITE_URL            URL pubblica dell'istanza (= SITE_URL iniettata da ELEFIX)
 *   APP_VERSION         versione semver dell'installer
 *   UPDATER_ENDPOINT    URL del manifest di aggiornamento su ELEFIX
 *   UPDATER_PUBLIC_KEY  chiave pubblica che verifica gli aggiornamenti
 *
 * Vedi ELEFIX docs/PRODUCT_INTEGRATION_GUIDE.md §31.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const qui = dirname(fileURLToPath(import.meta.url));
const radice = join(qui, "..");

const APP_ID = process.env.APP_ID || "it.elefix.getinvolved.dev";
const APP_NAME = process.env.APP_NAME || "GetInvolved";
const SITE_URL = process.env.SITE_URL || "https://getinvolved.example.com";
const APP_VERSION = process.env.APP_VERSION || "0.1.0";
// GetInvolved: l'app per Windows serve alla cassa e allo scanner, quindi si apre sul
// pannello. Senza sessione il pannello rimanda al login del sito e poi torna qui.
const START_PATH = process.env.START_PATH || "/gestione/";
const UPDATER_ENDPOINT = process.env.UPDATER_ENDPOINT || "";
const UPDATER_PUBLIC_KEY = process.env.UPDATER_PUBLIC_KEY || "";

const percorsoConfig = join(radice, "src-tauri", "tauri.conf.json");
const config = JSON.parse(readFileSync(percorsoConfig, "utf8"));

/**
 * Nome del file eseguibile, ricavato dal nome dell'app dell'istanza.
 *
 * Senza `mainBinaryName` Tauri chiama il binario come il **pacchetto Cargo**:
 * `elefix-desktop-shell.exe`, identico per ogni prodotto e ogni cliente. Lo si
 * vede nel percorso di installazione, in Gestione attività, nel collegamento e
 * in ogni avviso di Windows — dove un nome generico non dice niente a chi lo
 * legge, e su un PC con due gusci ELEFIX installati non distingue nemmeno quale
 * sia quale (PIG §31.5).
 *
 * Il nome arriva dal branding del tenant, cioè da testo libero: diventando un
 * nome di file va ripulito. I caratteri vietati da Windows spariscono, gli spazi
 * si normalizzano, e punti e spazi finali si tagliano perche' Windows non li
 * ammette in coda a un nome. Se non resta niente di utilizzabile si ripiega su
 * un nome fisso: meglio generico che non installabile.
 */
function nomeBinario(nome) {
  const vietati = new Set(["<", ">", ":", '"', "/", "\\", "|", "?", "*"]);
  const pulito = Array.from(nome || "")
    // Vietati da Windows nei nomi di file, piu' i caratteri di controllo.
    .filter((c) => !vietati.has(c) && c.charCodeAt(0) >= 32)
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    // Windows non ammette punti o spazi in coda a un nome di file.
    .replace(/[. ]+$/, "");
  // Nomi riservati dal DOS, ancora rifiutati da Windows.
  const riservati = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
  return pulito && !riservati.test(pulito) ? pulito : "ELEFIX App";
}

config.productName = APP_NAME;
config.mainBinaryName = nomeBinario(APP_NAME);
config.identifier = APP_ID;
config.version = APP_VERSION;

const finestra = config.app.windows[0];
finestra.title = APP_NAME;
finestra.url = `${SITE_URL.replace(/\/+$/, "")}${START_PATH}`;
// La versione installata viaggia nella User-Agent: è così che il web sa di
// girare dentro il guscio e può applicare il gate, esattamente come
// `ElefixApp/<code>` fa su Android (`shared/src/elefixApp/guscio.ts`).
finestra.userAgent =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  `Chrome/124.0.0.0 Safari/537.36 ElefixDesktop/${APP_VERSION}`;

// Aggiornamento automatico: acceso SOLO con endpoint e chiave **insieme**.
// Senza, l'updater resterebbe configurato ma non verificherebbe nulla — meglio
// spento e dichiarato che acceso e cieco.
//
// La mezza configurazione e' un **errore di build**, non un avviso, perche'
// produce un guscio che non si avvia: `main.rs` registra il plugin updater
// quando vede la chiave, questo script toglie `plugins.updater` quando manca
// l'endpoint, e un plugin registrato senza la sua configurazione fa fallire
// l'avvio in silenzio (nessuna finestra, nessuna console: solo un'icona che non
// fa niente). Meglio una build rossa con scritto cosa manca.
const endpoint = UPDATER_ENDPOINT.trim();
const chiave = UPDATER_PUBLIC_KEY.trim();

// L'endpoint dev'essere assoluto: la CI lo compone concatenando un secret
// (`${ELEFIX_BASE_URL}/api/v1/...`), e con il secret vuoto resta un percorso
// relativo — "presente" per un `if`, ma che non porta da nessuna parte.
const endpointValido = /^https?:\/\/[^/]+\/.+/.test(endpoint);

if (chiave && !endpointValido) {
  throw new Error(
    `[prepare] Chiave updater presente ma endpoint mancante o relativo (${endpoint || "vuoto"}). ` +
      "Passa UPDATER_ENDPOINT assoluto, oppure togli anche UPDATER_PUBLIC_KEY: " +
      "mezza configurazione compila e poi non si avvia.",
  );
}

config.plugins ??= {};
config.bundle ??= {};
if (endpointValido && chiave) {
  config.plugins.updater = { endpoints: [endpoint], pubkey: chiave };
  // Senza questo `tauri build` NON produce `*-setup.exe.sig`: il default e'
  // `false`. La CI caricherebbe `signature=""`, `update.json` servirebbe una
  // firma vuota e il guscio la rifiuterebbe — auto-update configurato, chiamato
  // davvero, e che non parte mai (PIG §31.5). Si accende INSIEME all'updater
  // e si spegne insieme: un `.sig` senza chiave che lo verifichi e' inutile.
  config.bundle.createUpdaterArtifacts = true;
} else {
  delete config.plugins.updater;
  config.bundle.createUpdaterArtifacts = false;
  console.warn(
    "[prepare] Chiave di aggiornamento assente: l'app non si aggiornerà da sola.",
  );
}

writeFileSync(percorsoConfig, `${JSON.stringify(config, null, 2)}\n`, "utf8");

// La capability concede i permessi nativi SOLO all'origine dell'istanza: se
// restasse il placeholder, la pagina vera non potrebbe chiamare il ponte.
//
// Due voci e non una: i pattern di Tauri confrontano l'URL **intero**, quindi
// la sola radice autorizza la sola radice. Senza `/*` il ponte smetterebbe di
// esistere appena l'app naviga su `/app/registro`, e la finestra di stampa —
// che apre un documento sotto `/api/v1/...` — non potrebbe nemmeno chiudersi
// da sola.
const percorsoCapability = join(radice, "src-tauri", "capabilities", "remote.json");
const capability = JSON.parse(readFileSync(percorsoCapability, "utf8"));
const origine = SITE_URL.replace(/\/+$/, "");
capability.remote.urls = [origine, `${origine}/*`];
writeFileSync(percorsoCapability, `${JSON.stringify(capability, null, 2)}\n`, "utf8");

// `frontendDist` deve esistere anche se non serve: il contenuto vero è remoto.
const www = join(radice, "www");
if (!existsSync(www)) {
  mkdirSync(www, { recursive: true });
  writeFileSync(
    join(www, "index.html"),
    "<!doctype html><meta charset='utf-8'><title>ELEFIX</title>\n",
    "utf8",
  );
}

console.log(`[prepare] ${APP_NAME} ${APP_VERSION} → ${finestra.url} (${APP_ID})`);
