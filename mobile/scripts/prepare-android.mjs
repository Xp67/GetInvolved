// Patcha il progetto Android generato da `npx cap add android` per una build
// release firmata, parametrica per-istanza. Da lanciare DOPO `cap add android`
// e DOPO aver copiato `android/app/google-services.json`.
//
// Cosa fa (idempotente — rilanciabile senza duplicare):
//   1. classpath dei Gradle plugin Google Services + Crashlytics (project).
//   2. apply dei plugin nell'app (google-services è già applicato dal blocco
//      condizionale che Capacitor genera quando google-services.json esiste →
//      non lo ri-applichiamo per non avere "plugin already applied").
//   3. versionCode / versionName da env (ANDROID_VERSION_CODE / _NAME).
//   4. signingConfig release che legge il keystore da env (ANDROID_KEYSTORE_*).
//   5. plugin locali (copia dei sorgenti + registrazione in MainActivity):
//      - ApkUpdater (aggiornamento in-app): permesso REQUEST_INSTALL_PACKAGES e
//        FileProvider dedicato;
//      - ShellDownloads (download di PDF/CSV/foto dalla WebView): FileProvider
//        dedicato sulla cartella privata Download;
//      - ShellCamera (foto dalla fotocamera): permesso CAMERA e FileProvider
//        dedicato sulla cartella cache in cui l'app fotocamera scrive lo
//        scatto. Il permesso CAMERA serve anche allo scanner dei biglietti
//        (getUserMedia nella WebView) quando lo staff usa l'app all'ingresso.
//      - ShellScreenshot (cattura per il widget di segnalazione ELEFIX):
//        nessun permesso e nessun FileProvider — si leggono i pixel della
//        propria finestra, non lo schermo del dispositivo (guida ELEFIX §6.6).
//   6. allowBackup="false" (il cookie di sessione persistito dalla WebView non
//      finisce nei backup del telefono).
//
// Regole comuni ai plugin locali: PIG §26.14-quinquies. La fonte di verita' e'
// mobile/native/, MAI mobile/android/ (rigenerata a ogni build).
//
// La struttura del Gradle generato dipende dalla versione di Capacitor: se una
// release futura cambia il template, aggiornare i match qui sotto.
import fs from "node:fs";
import path from "node:path";

const ANDROID = path.resolve("android");
const projGradle = path.join(ANDROID, "build.gradle");
const appGradle = path.join(ANDROID, "app", "build.gradle");

const GMS_VERSION = process.env.GMS_PLUGIN_VERSION || "4.4.2";
const CRASHLYTICS_VERSION = process.env.CRASHLYTICS_PLUGIN_VERSION || "3.0.2";
const VERSION_CODE = process.env.ANDROID_VERSION_CODE || "1";
const VERSION_NAME = process.env.ANDROID_VERSION_NAME || "1.0.0";

function read(p) {
  if (!fs.existsSync(p)) {
    console.error(`File non trovato: ${p}. Hai lanciato 'npx cap add android'?`);
    process.exit(1);
  }
  return fs.readFileSync(p, "utf8");
}
function write(p, s) {
  fs.writeFileSync(p, s);
  console.log("patched", path.relative(process.cwd(), p));
}

// ── 1. Project build.gradle: classpath dei plugin in buildscript.dependencies ──
{
  let g = read(projGradle);
  const adds = [];
  if (!g.includes("com.google.gms:google-services")) {
    adds.push(`        classpath 'com.google.gms:google-services:${GMS_VERSION}'`);
  }
  if (!g.includes("com.google.firebase:firebase-crashlytics-gradle")) {
    adds.push(`        classpath 'com.google.firebase:firebase-crashlytics-gradle:${CRASHLYTICS_VERSION}'`);
  }
  if (adds.length) {
    const patched = g.replace(
      /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/,
      `$1\n${adds.join("\n")}`,
    );
    if (patched === g) {
      console.error("Impossibile trovare buildscript { dependencies { ... } } in build.gradle");
      process.exit(1);
    }
    write(projGradle, patched);
  } else {
    console.log("project build.gradle: classpath già presenti");
  }
}

// ── 2. App build.gradle: plugin + versioni + signing ──────────────────────────
{
  let g = read(appGradle);

  // 2a. Crashlytics plugin (google-services è applicato dal blocco condizionale
  //     già generato da Capacitor; lo ri-applichiamo solo se assente del tutto).
  if (!g.includes("com.google.firebase.crashlytics")) {
    g += `\napply plugin: 'com.google.firebase.crashlytics'\n`;
  }
  if (!g.includes("com.google.gms.google-services")) {
    g += `\napply plugin: 'com.google.gms.google-services'\n`;
  }

  // 2b. versionCode / versionName da env.
  g = g.replace(/versionCode\s+\d+/, `versionCode ${VERSION_CODE}`);
  g = g.replace(/versionName\s+"[^"]*"/, `versionName "${VERSION_NAME}"`);

  // 2c. signingConfigs release (keystore da env). Idempotente.
  if (!g.includes("signingConfigs {")) {
    const signingBlock = `
    signingConfigs {
        release {
            def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
            if (ksPath != null && new File(ksPath).exists()) {
                storeFile file(ksPath)
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }`;
    const patched = g.replace(/android\s*\{/, `android {\n${signingBlock}`);
    if (patched === g) {
      console.error("Impossibile trovare il blocco android { ... } in app/build.gradle");
      process.exit(1);
    }
    g = patched;
  }
  // Aggancia la signingConfig al buildType release (se non già presente).
  if (!/release\s*\{[^}]*signingConfig/.test(g)) {
    g = g.replace(
      /(buildTypes\s*\{\s*release\s*\{)/,
      `$1\n            signingConfig signingConfigs.release`,
    );
  }

  write(appGradle, g);
}

// ── Plugin locali: ApkUpdater + ShellDownloads + ShellCamera + ShellScreenshot ─
// Copia i plugin locali (mobile/native/java/**) nel progetto generato, li
// registra in MainActivity (i plugin non provenienti da node_modules vanno
// registrati a mano, prima di super.onCreate) e prepara i prerequisiti Android:
//   - aggiornamento in-app: permesso REQUEST_INSTALL_PACKAGES e FileProvider
//     `${applicationId}.apkupdater` (dall'API 24 un URI file:// passato
//     all'installer solleva FileUriExposedException);
//   - download dalla WebView: FileProvider `${applicationId}.shelldownloads`
//     sulla cartella privata Download, per aprire il PDF scaricato col
//     visualizzatore di sistema (stesso motivo: niente file://);
//   - scatto foto: permesso CAMERA (dichiararlo e' cio' che fa comparire il
//     dialogo di sistema al primo tap) e FileProvider
//     `${applicationId}.shellcamera` sulla cache, con cui si passa all'app
//     fotocamera il file su cui scrivere.
// Tutto idempotente: rilanciabile senza duplicare nulla.
{
  const nativeSrc = path.resolve("native", "java");
  const javaRoot = path.join(ANDROID, "app", "src", "main", "java");

  // 1. Copia ricorsiva dei sorgenti del plugin (sovrascrive: la fonte di
  //    verità è il repo, non il progetto generato).
  function copyTree(from, to) {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dst = path.join(to, entry.name);
      if (entry.isDirectory()) copyTree(src, dst);
      else fs.copyFileSync(src, dst);
    }
  }
  if (fs.existsSync(nativeSrc)) {
    copyTree(nativeSrc, javaRoot);
    console.log("copiato native/java → android/app/src/main/java");
  } else {
    console.error(`Sorgenti del plugin non trovati in ${nativeSrc}`);
    process.exit(1);
  }

  // 2. Registrazione in MainActivity. Il file sta sotto il package
  //    dell'applicationId (variabile per istanza): lo cerchiamo per nome.
  function findFile(dir, name) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = findFile(p, name);
        if (found) return found;
      } else if (entry.name === name) {
        return p;
      }
    }
    return null;
  }
  const mainActivity = findFile(javaRoot, "MainActivity.java");
  if (!mainActivity) {
    console.error("MainActivity.java non trovata nel progetto generato.");
    process.exit(1);
  }
  {
    const PLUGINS = [
      "it.elefix.shell.ApkUpdaterPlugin",
      "it.elefix.shell.DownloadsPlugin",
      "it.elefix.shell.CameraPlugin",
      "it.elefix.shell.ScreenshotPlugin",
    ];
    let m = fs.readFileSync(mainActivity, "utf8");
    const missing = PLUGINS.filter((p) => !m.includes(`${p}.class`));
    if (missing.length === 0) {
      console.log("MainActivity: plugin locali già registrati");
    } else if (m.includes("super.onCreate")) {
      // onCreate già iniettato da un run precedente (o da un plugin nuovo
      // aggiunto dopo): infiliamo solo le registrazioni mancanti, sempre PRIMA
      // di super.onCreate — dopo, Capacitor ha già costruito il bridge.
      const patched = m.replace(
        /([ \t]*)super\.onCreate\(/,
        `${missing.map((p) => `$1registerPlugin(${p}.class);\n`).join("")}$1super.onCreate(`,
      );
      if (patched === m) {
        console.error("Impossibile aggiungere i plugin in MainActivity (template cambiato?).");
        process.exit(1);
      }
      write(mainActivity, patched);
    } else {
      // Il template Capacitor genera una classe vuota: `... MainActivity
      // extends BridgeActivity {}`. Le inseriamo l'onCreate con le
      // registrazioni (che DEVONO precedere super.onCreate).
      const patched = m.replace(
        /(class\s+MainActivity\s+extends\s+BridgeActivity\s*\{)/,
        `$1
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
${missing.map((p) => `        registerPlugin(${p}.class);`).join("\n")}
        super.onCreate(savedInstanceState);
    }
`,
      );
      if (patched === m) {
        console.error("Impossibile patchare MainActivity (template cambiato?).");
        process.exit(1);
      }
      write(mainActivity, patched);
    }
  }

  // 3. Percorsi esposti dai FileProvider: solo le due cartelle in cui i plugin
  //    scrivono (APK in cache, download in files/Download), niente altro.
  const xmlDir = path.join(ANDROID, "app", "src", "main", "res", "xml");
  fs.mkdirSync(xmlDir, { recursive: true });
  fs.writeFileSync(
    path.join(xmlDir, "apk_updater_paths.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="apk-updates" path="updates/" />
</paths>
`,
  );
  fs.writeFileSync(
    path.join(xmlDir, "shell_downloads_paths.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <external-files-path name="shell-downloads" path="Download/" />
</paths>
`,
  );
  fs.writeFileSync(
    path.join(xmlDir, "shell_camera_paths.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="shell-camera" path="camera/" />
</paths>
`,
  );

  // 4. Manifest: permesso + provider.
  const manifestPath = path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml");
  let man = read(manifestPath);
  if (!man.includes("android.permission.REQUEST_INSTALL_PACKAGES")) {
    man = man.replace(
      /([ \t]*)<\/manifest>/,
      `    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n$1</manifest>`,
    );
  }
  // CAMERA: senza la dichiarazione qui, `requestPermissionForAlias` non
  // mostrerebbe nessun dialogo e lo scatto fallirebbe in silenzio.
  // `android.hardware.camera` NON e' required: un tablet senza fotocamera deve
  // poter installare l'app lo stesso (il tasto foto semplicemente non compare).
  if (!man.includes("android.permission.CAMERA")) {
    man = man.replace(
      /([ \t]*)<\/manifest>/,
      `    <uses-permission android:name="android.permission.CAMERA" />\n`
      + `    <uses-feature android:name="android.hardware.camera" android:required="false" />\n$1</manifest>`,
    );
  }
  // `${applicationId}` è un placeholder del manifest merger, non JS: le righe
  // sono in stringhe single-quoted proprio per non farlo interpolare qui.
  const fileProvider = (authoritySuffix, pathsRes) => [
    '        <provider',
    '            android:name="androidx.core.content.FileProvider"',
    `            android:authorities="\${applicationId}${authoritySuffix}"`,
    '            android:exported="false"',
    '            android:grantUriPermissions="true">',
    '            <meta-data',
    '                android:name="android.support.FILE_PROVIDER_PATHS"',
    `                android:resource="@xml/${pathsRes}" />`,
    "        </provider>",
  ].join("\n");
  const PROVIDERS = [
    [".apkupdater", "apk_updater_paths"],
    [".shelldownloads", "shell_downloads_paths"],
    [".shellcamera", "shell_camera_paths"],
  ];
  for (const [suffix, res] of PROVIDERS) {
    if (man.includes(suffix)) continue;
    man = man.replace(/([ \t]*)<\/application>/, `${fileProvider(suffix, res)}\n$1</application>`);
  }
  write(manifestPath, man);
}

// ── Hardening: niente backup dell'app (adb backup / cloud) ──────────────────
// La WebView persiste su disco il cookie di sessione: escludendo l'app dai
// backup, quel segreto non puo' essere estratto da un backup del telefono. Idempotente:
// se il manifest è già a false (o l'attributo manca) non tocca nulla.
{
  const manifest = path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml");
  let m = read(manifest);
  if (m.includes('android:allowBackup="true"')) {
    write(manifest, m.replace('android:allowBackup="true"', 'android:allowBackup="false"'));
  }
}

// ── Rientro nell'app dal login Google (PIG §29.12) ─────────────────────────
// Dentro il guscio il giro Google gira nel browser di sistema (Google rifiuta
// l'OAuth in WebView, e comunque ogni host diverso da server.url finisce in
// ACTION_VIEW). Per tornare nell'app, il completamento del prodotto rimanda
// Chrome a `<applicationId>://auth/social?code=…`: questo intent-filter è cio'
// che fa riaprire il guscio (launchMode singleTask → onNewIntent → il plugin
// `App` emette `appUrlOpen`; a freddo `getLaunchUrl`). Lo schema e'
// `${applicationId}`: unico per app white-label, e lo stesso valore che il
// backend legge da ANDROID_APP_ID per costruire il redirect. Il placeholder e'
// del manifest merger, non JS: la riga e' in una stringa single-quoted apposta.
// Idempotente: se l'intent-filter del rientro c'e' gia', non tocca nulla.
{
  const manifestPath = path.join(ANDROID, "app", "src", "main", "AndroidManifest.xml");
  let man = read(manifestPath);
  if (man.includes('android:scheme="${applicationId}"')) {
    console.log("manifest: intent-filter del rientro già presente");
  } else {
    const filtro = [
      "            <intent-filter>",
      '                <action android:name="android.intent.action.VIEW" />',
      '                <category android:name="android.intent.category.DEFAULT" />',
      '                <category android:name="android.intent.category.BROWSABLE" />',
      '                <data android:scheme="${applicationId}" />',
      "            </intent-filter>",
    ].join("\n");
    // Il primo </activity> dopo MainActivity: nel template Capacitor e' l'unica
    // activity, e il filtro va DENTRO di essa, non nell'<application>.
    const idx = man.indexOf('android:name=".MainActivity"');
    const chiusura = idx >= 0 ? man.indexOf("</activity>", idx) : -1;
    if (chiusura < 0) {
      console.error("MainActivity non trovata nel manifest (template cambiato?).");
      process.exit(1);
    }
    // Via lo spazio bianco prima di </activity>, cosi' l'indentazione resta pulita.
    const testa = man.slice(0, chiusura).replace(/\s+$/, "");
    man = `${testa}\n\n${filtro}\n\n        ${man.slice(chiusura)}`;
    write(manifestPath, man);
  }
}

console.log("Android pronto per ./gradlew assembleRelease");
