# GetInvolved — Shell mobile (Capacitor)

Shell Android **generico** che impacchetta l'istanza GetInvolved in un'app nativa
con notifiche push (FCM) e Crashlytics. Carica il sito hostato dell'istanza via
`server.url`: **non contiene codice di prodotto** — l'app *è* il sito, con in più
i plugin nativi. Aggiornare l'istanza su ELEFIX aggiorna l'app al refresh, senza
nuovo APK.

Contratto e codice prodotto-side: ELEFIX `docs/PRODUCT_INTEGRATION_GUIDE.md §26`.
Lato web il gate, lo splash e i ponti sono in
[`shared/src/elefixApp/`](../shared/src/elefixApp/) (gate e aggiornamento in-app in
`GuscioGate.tsx`, push in `push.ts`, ponti e splash in `guscio.ts`, PDF in `file.ts`),
usato dal sito (`client/`) e dal pannello (`admin/`). Rientro del login Google
nell'app: `client/src/auth/google.ts` e `backend/accesso_social/`.
Documentazione: [`docs/ELEFIX.md`](../docs/ELEFIX.md), "Comunicazione e app".

## Cosa fa il guscio oltre a mostrare il sito

| Capacità | Dove | Perché |
|---|---|---|
| Push FCM + Crashlytics | plugin `@capacitor-firebase/*` | biglietti confermati, promemoria, avvisi, «il cancello è aperto» (§26.5) |
| **Splash nativo** | `@capacitor/splash-screen`, `launchAutoHide: false` | senza, l'avvio a freddo è una schermata bianca finché il sito remoto non arriva (§26.8). Lo nasconde il web (`nascondiSplash` in `GuscioGate`) o `www/index.html` se il server è irraggiungibile |
| **Aggiornamento in-app** | `native/…/ApkUpdaterPlugin.java` | fuori dal Play Store l'APK non si aggiorna da solo: download dentro l'app con barra e installer di sistema (§26.14). Sugli APK precedenti il web ripiega sul download nel browser |
| **Download dei file** | `native/…/DownloadsPlugin.java` | una WebView non è un browser: senza `DownloadListener` «Scarica PDF» non fa *niente*. Il plugin scarica nella cartella privata (cookie di sessione ri-inoltrato) e apre il file col visualizzatore di sistema (§26.14-bis) |
| **Foto dalla fotocamera** | `native/…/CameraPlugin.java` | oggi nessuna pagina di GetInvolved la usa; `<input capture>` in WebView degrada in silenzio nella galleria; il plugin è esplicito e riporta perché la foto non c'è (§26.14-ter) |

I plugin locali vivono in `native/java/` — **mai** in `android/`, che è
rigenerata a ogni build. `scripts/prepare-android.mjs` li copia nel progetto
generato, li registra in `MainActivity` (prima di `super.onCreate`) e dichiara
permessi e `FileProvider` nel manifest, in modo idempotente. Regole comuni:
PIG §26.14-quinquies (in particolare: niente multi-catch fra tipi imparentati,
si compila per `minSdk 22`, dal web il ponte è sempre feature-detected).

Non c'è `ShellPrint` (§26.14-quater): GetInvolved non ha un tasto «Stampa» — i
documenti escono come PDF, che il `DownloadListener` consegna al visualizzatore
di sistema, da cui si stampa.

## Cosa cambia per istanza (white-label)

Solo 4 parametri, nessun codice:

| Parametro | Sorgente | Esempio |
|---|---|---|
| `APP_ID` | env iniettata `ANDROID_APP_ID` | `it.elefix.getinvolved.acme` |
| `APP_NAME` | branding del tenant | `Immobiliare Acme` |
| `SITE_URL` | env iniettata `SITE_URL` | `https://acme.getinvolvd.com` |
| `google-services.json` | app Android del tenant nel progetto Firebase condiviso | file in `android/app/` |

## Prerequisiti

- Node 20, Android Studio (SDK + JDK 17).
- Un'app Android registrata nel **progetto Firebase condiviso** ELEFIX con
  `applicationId == APP_ID`, e il suo `google-services.json`.

## Build (per una istanza)

```sh
cd mobile
npm install

# 1. Parametri dell'istanza (oppure esportali in env / CI)
export APP_ID="it.elefix.getinvolved.<slug>"
export APP_NAME="<Nome tenant>"
export SITE_URL="https://<istanza>"

# 2. Genera il progetto Android (rigenerato per ogni build white-label)
npx cap add android

# 2b. Genera l'icona dell'app dai sorgenti in mobile/assets/ (vedi assets/README.md).
#     Se non ci sono sorgenti, resta l'icona di default Capacitor.
npm run generate:assets

# 3. Copia il google-services.json dell'app Android del tenant
cp /percorso/google-services.json android/app/google-services.json

# 4. Applica i Gradle plugin Firebase + signing + versioni, copia e registra i
#    plugin locali (native/java), dichiara permessi e FileProvider:
npm run prepare:android

# 5. Sincronizza e apri Android Studio per build/run dell'APK firmato
npx cap sync
npx cap open android
```

## Build automatica (CI)

La pipeline [`.github/workflows/mobile-android.yml`](../.github/workflows/mobile-android.yml)
sforna l'APK firmato senza Android Studio. Di norma è **ELEFIX** a lanciarla dal
pannello istanza (sezione "App Android" → "Build APK"), riempiendo tutti gli
input per-istanza (`instance_slug`, `app_id`, `app_name`, `site_url`,
`version_name`, `version_code`). Trigger manuale: **Actions → "Build Android app"
→ Run workflow**.

Secret da configurare una volta — **tutti condivisi, nessuno per-tenant** (il
`google-services.json` lo scarica da ELEFIX via `instance_slug`). ELEFIX li
scrive da solo al primo "Build APK" se il PAT ha lo scope *Secrets: Read and
write*:

| Secret | Contenuto |
|---|---|
| `ELEFIX_BASE_URL` | URL base **pubblica** di ELEFIX (es. `https://elefix.getinvolvd.com`) |
| `ELEFIX_CI_TOKEN` | token CI condiviso (= `ELEFIX_CI_TOKEN` lato ELEFIX) |
| `ANDROID_KEYSTORE_BASE64` | base64 del keystore `.jks` di firma (uno per tutte le app) |
| `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` | credenziali di firma |

La CI esegue: `cap add android` (con APP_ID/APP_NAME/SITE_URL) → scarica
l'icona dell'istanza (opzionale) e genera icone + **splash** (sempre, anche
senza icona: tinta unita scura) → **scarica il `google-services.json` da
ELEFIX** (`GET /api/v1/push/ci/instances/<slug>/google-services.json` col token
CI; ELEFIX l'ha già generato registrando l'app su Firebase, Fase D) →
[`scripts/prepare-android.mjs`](scripts/prepare-android.mjs) (plugin Firebase +
signing config + versioni + plugin locali) → `./gradlew assembleRelease` →
carica l'APK come artifact **e** lo ricarica su ELEFIX (`.../apk-upload/`).

> Nota: `prepare-android.mjs` patcha il Gradle generato da Capacitor con match
> testuali; se un upgrade di Capacitor cambia il template, vanno riverificati.

## Note

- `cleartext: false` in `capacitor.config.ts`. Mettilo `true` SOLO per puntare a
  un dev server http in LAN durante lo sviluppo.
- Crashlytics non richiede codice di prodotto: cattura crash nativi + JS della
  WebView una volta applicato il plugin Gradle.
- La registrazione del device token e il deep-link delle notifiche vivono nel
  **web del prodotto** ([`shared/src/elefixApp/push.ts`](../shared/src/elefixApp/push.ts),
  variante B bridge-only della guida §26.5-bis), non qui.
- Gli APK compilati **prima** dei plugin locali non hanno il ponte: il web li
  riconosce (feature-detection) e degrada — download nel browser invece che
  in-app, tasto fotocamera nascosto. È il caso in cui ELEFIX pubblica un
  `latest_version_code` più alto e il gate versione propone l'aggiornamento.
