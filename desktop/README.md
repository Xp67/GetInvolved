# GetInvolved — Guscio desktop Windows (Tauri)

Guscio **generico** che impacchetta l'istanza GetInvolved in un'applicazione
Windows: apre `SITE_URL` in WebView2 e aggiunge notifiche di sistema, apertura
link esterni, salvataggio file e una finestra di stampa. **Non contiene codice
di prodotto** — l'app *è* il sito, con in più le capacità native.

Serve all'amministrazione che sta in ufficio tutto il giorno sul registro, sulle
commesse e sui consuntivi: un'icona nel menu Start, la finestra sua, le
notifiche di sistema quando arriva una firma o una disponibilità.

Contratto e codice prodotto-side: ELEFIX `docs/PRODUCT_INTEGRATION_GUIDE.md §31`.
Lato web il riconoscimento del guscio, il gate e i ponti sono in
[`shared/src/elefixApp/`](../shared/src/elefixApp/) (`guscio.ts`, `GuscioGate.tsx`,
`file.ts`, `avvioAutomatico.ts`). Si apre sul pannello (`/gestione/`): è pensata per la
cassa e lo scanner all'ingresso.

## Cosa cambia per istanza (white-label)

Solo parametri, nessun codice:

| Parametro | Sorgente | Esempio |
|---|---|---|
| `APP_ID` | env iniettata `DESKTOP_APP_ID` | `it.elefix.getinvolved.acme` |
| `APP_NAME` | branding del tenant | `Acme Service` |
| `SITE_URL` | env iniettata `SITE_URL` | `https://acme.getinvolvd.com` |
| `APP_VERSION` | passata dalla CI | `1.4.0` |
| nome dell'eseguibile | derivato da `APP_NAME` (`mainBinaryName`) | `Acme Service.exe` |
| `UPDATER_ENDPOINT` | ELEFIX | `…/api/v1/desktop/instances/acme/update.json` |
| `UPDATER_PUBLIC_KEY` | Integrazioni ELEFIX (condivisa) | `dW50cnVzdGVk…` |

## Perché Tauri e non Electron

L'installer NSIS sta in pochi MB contro il centinaio di Electron. Non è
estetica: per la regola ELEFIX gli artefatti si **streammano** dal container
(mai una URL firmata MinIO al browser), quindi ogni download di ogni cliente
passa dalla nostra origine. WebView2 è inoltre già presente su Windows 10 e 11,
e l'installer sa scaricarlo da sé quando manca.

## Build locale (per una istanza)

```sh
cd desktop
npm install

export APP_ID="it.elefix.getinvolved.acme"
export APP_NAME="Acme Service"
export SITE_URL="https://acme.getinvolvd.com"
export APP_VERSION="1.0.0"

npm run build          # prepare + tauri build → NSIS in src-tauri/target/release/bundle/
```

Prerequisiti: Node 20+, Rust stabile (`rustup`), e su Windows i Build Tools di
Visual Studio con il carico "Sviluppo di applicazioni desktop con C++".

Per verificare **solo il cablaggio** (comandi del ponte dichiarati in `build.rs`
e concessi nella capability) senza produrre l'installer:

```sh
node scripts/prepare-windows.mjs && cd src-tauri && cargo check
```

`generate_context!` valida che ogni permission citata in
`capabilities/remote.json` esista: se `cargo check` passa, il ponte è cablato.

In genere però la build **non si lancia a mano**: la dispatcha ELEFIX dalla
pagina istanza (card "App Desktop Windows"), che riempie tutti gli input e
raccoglie l'installer — vedi
[`.github/workflows/desktop-windows.yml`](../.github/workflows/desktop-windows.yml).

## Icona

`src-tauri/icons/icon.png` e `icon.ico` sono l'icona **di default** del prodotto
(una «G» su fondo scuro, rigenerabile). La CI la
sovrascrive con quella caricata dall'admin nel pannello ELEFIX, se c'è, e da lì
`npx tauri icon` deriva tutte le dimensioni Windows. I default restano nel repo
perché senza `icon.ico` il bundle NSIS non parte: un'istanza senza icona
personalizzata deve poter compilare lo stesso.

## Firma e avviso di Windows

Certificato di code signing e chiave degli aggiornamenti sono **condivisi** e
vivono nelle Integrazioni ELEFIX: su Windows la firma attesta chi *pubblica* il
software, non quale cliente lo usa.

Senza certificato la build riesce lo stesso, ma al primo avvio Windows mostra
«Windows ha protetto il PC»: l'utente deve scegliere «Ulteriori informazioni →
Esegui comunque». La pagina di installazione servita da ELEFIX lo dice in
anticipo, così non sembra un virus.

## Aggiornamento automatico

Il guscio controlla da solo se esiste una build più recente: **all'avvio e poi
ogni ora** ([`src-tauri/src/main.rs`](src-tauri/src/main.rs),
`avvia_aggiornamenti`). Se la trova, mostra una notifica di sistema, scarica,
installa e riavvia l'app senza che nessuno debba toccare niente.

Il giro completo:

1. il guscio chiede `GET …/desktop/instances/<slug>/update.json`;
2. ELEFIX risponde con versione, URL dell'installer e **firma**, oppure `204`
   se non c'è niente da proporre (compreso il caso di addon disattivato);
3. se la versione è più recente di quella compilata nell'eseguibile, il pacchetto
   viene scaricato, **verificato con la chiave pubblica** e installato;
4. l'app riparte sulla nuova versione.

Tre cose da tenere a mente:

- **il contenuto del prodotto non passa di qui.** Registro, commesse,
  consuntivi arrivano dall'istanza a ogni caricamento della pagina: un guscio
  vecchio vede comunque il sito aggiornato. L'installer serve solo quando cambia
  il guscio — ponte nativo, icona, nome;
- **l'aggiornamento è immediato, anche a metà giornata.** L'installer NSIS gira
  in modalità passiva e l'app torna su in una decina di secondi. La notifica che
  precede il riavvio esiste perché chi lavora non pensi a un crash;
- **il `.sig` deve esistere ed essere valido.** `prepare-windows.mjs` accende
  `bundle.createUpdaterArtifacts` insieme a `plugins.updater` (il default Tauri
  è `false`: senza, `tauri build` non produce nessun `.sig` e l'auto-update
  sembra configurato ma non parte mai). Se c'è anche il certificato Authenticode,
  la CI **rifirma** il `.sig` dopo `signtool`, perché la firma Windows modifica
  il PE e invalida quella dell'updater; e fallisce se la chiave c'è e il `.sig`
  manca, invece di caricare un installer che non si aggiornerà.

Senza `UPDATER_PUBLIC_KEY` l'auto-update è **spento** e il plugin non viene
nemmeno registrato: si aggiorna riscaricando l'installer da ELEFIX. Chiave ed
endpoint devono esserci **entrambi**: `prepare-windows.mjs` fa fallire la build
se ne trova solo uno, perché quella combinazione compila e poi non si avvia
(vedi *Se l'app non si apre*).

## Il ponte verso il web

Il guscio inietta `window.ElefixDesktop` a ogni caricamento della finestra
principale:

```ts
window.ElefixDesktop?.notify("Firma completata", "Commessa 12/2026 firmata dal cliente");
window.ElefixDesktop?.openExternal("https://esempio.it");
await window.ElefixDesktop?.saveFile("consuntivo_3_2026.pdf", blob);
await window.ElefixDesktop?.print("https://istanza/api/v1/.../?auto=1");
await window.ElefixDesktop?.autostart?.enable();      // avvio all'accensione del PC
const acceso = await window.ElefixDesktop?.autostart?.isEnabled();
```

Nessun campo `app`: esiste **solo** nel ponte di ELEFIX Desktop (l'app della
piattaforma, UA `ElefixWindows/`), ed è il modo in cui il web distingue i due
gusci (PIG §31.4).

**Ogni comando del ponte va dichiarato in `build.rs` e concesso in
`capabilities/remote.json`.** La pagina è remota, e da tauri 2.11.1 ogni IPC da
origine remota passa dall'ACL anche senza un manifest dell'app: un comando non
elencato in `AppManifest::commands` (che genera `allow-elefix-*`) e non citato
nella capability viene rigettato con «Command … not allowed by ACL». Il rifiuto
è una promise respinta e non produce niente a schermo. Aggiungere un comando
significa toccare **tre** posti: `generate_handler!` in `main.rs`, l'elenco in
`build.rs`, la capability.

**Gli URL passati al ponte devono essere assoluti.** Di qua c'è un'API di
sistema, non un browser: un percorso relativo (`/api/v1/…`) non ha nessuna
pagina base contro cui essere risolto, e la chiamata fallisce.

Il frontend non importa nessun pacchetto e nel browser l'oggetto non esiste: le
chiamate diventano no-op. `saveFile` serve davvero — in WebView2 un
`<a download>` o un Blob salvato da JS non producono nulla di visibile, ed è lo
stesso problema che sull'app Android risolve il plugin `ShellDownloads`
(§26.14-bis). `FileLink` lato web passa da lì dentro il guscio.

`print` apre il documento in una finestra WebView2 a parte con il dialogo di
stampa di Windows (nessun `--kiosk-printing`: GetInvolved non ha un formato da
imporre, i documenti sono PDF A4). Oggi il prodotto non ha tasti «Stampa» —
il comando è nel ponte perché il guscio è generico.

## Avvio all'accensione del PC

`autostart` (`isEnabled` / `enable` / `disable`, plugin `tauri-plugin-autostart`
dietro i comandi `elefix_autostart_*`) mette l'app fra quelle che Windows apre
all'accesso dell'utente. Serve all'amministrazione che sta sul registro tutto il
giorno: il PC si accende e GetInvolved è già lì. Lato web è l'interruttore «Avvia
all'accensione del PC» del Profilo (`shared/src/elefixApp/avvioAutomatico.ts`,
`avvioAutomaticoDisponibile` / `leggiAvvioAutomatico` / `impostaAvvioAutomatico`).

Quattro cose da sapere:

- **Windows non chiede nessun permesso.** Un'app si mette in avvio scrivendo il
  proprio percorso in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
  (per-utente, come l'installazione `currentUser`, senza diritti di
  amministratore): nessuna finestra di sistema. Il consenso è l'interruttore che
  l'utente tocca. Da quel momento l'app compare in Impostazioni → App → Avvio e
  in Gestione attività, dove resta disattivabile anche senza passare dal
  Profilo.
- **Lo stato si legge dal sistema, non si salva.** `isEnabled()` guarda la voce
  `Run` **e** il flag di Gestione attività (`StartupApproved\Run`): se l'utente
  ha spento l'app da lì, l'interruttore lo mostra spento invece di mentire, e un
  `enable()` successivo riaccende anche quel flag. Il web mostra sempre lo
  stato *riletto* dopo la scrittura, non quello richiesto.
- **Sopravvive all'aggiornamento automatico.** La voce di registro contiene il
  percorso dell'eseguibile (`%LOCALAPPDATA%\<APP_NAME>\<APP_NAME>.exe`), che
  l'updater non sposta. Cambiare `APP_NAME` dell'istanza cambia invece cartella
  e nome: la vecchia voce resta orfana (Windows la ignora) e l'interruttore
  torna spento finché non lo si riaccende.
- **La disinstallazione non toglie la voce.** Non fa danni — Windows ignora un
  percorso che non esiste più — ma conviene spegnere l'interruttore prima.

`autostart` è **opzionale** nel contratto (PIG §31.5): un guscio precedente non
ce l'ha, e il web mostra l'interruttore solo se lo trova nel ponte.

## Se l'app non si apre

Il guscio è compilato con `windows_subsystem = "windows"`: nessuna console,
quindi un errore all'avvio non ha dove stamparsi. Per questo, quando l'avvio
fallisce, l'app scrive il motivo in

```
%LOCALAPPDATA%\ELEFIX\avvio-fallito.log
```

ed è la prima cosa da guardare. Per sapere *se* si tratta di un avvio fallito e
non di altro, senza ricompilare niente:

```powershell
$exe = Get-ChildItem "$env:LOCALAPPDATA\<Nome app>" -Filter "*.exe" |
       Where-Object { $_.Name -ne "uninstall.exe" } | Select-Object -First 1
$out = "$env:TEMP\shell-err.txt"
$p = Start-Process $exe.FullName -PassThru -RedirectStandardError $out
$p.WaitForExit(15000); "EXIT: $($p.ExitCode)"; Get-Content $out
```

- **`0xC0000409` (`-1073740791`) è un panic Rust**, non un buffer overrun:
  `[profile.release]` ha `panic = "abort"`, e su Windows un abort esce con quel
  codice.
- L'app è compilata come **GUI** e non ha una console propria — ma se si
  **redirige** stderr eredita l'handle, ed è così che si legge il messaggio di
  panic per esteso.

### La trappola già vista: plugin senza configurazione

`prepare-windows.mjs` toglie `plugins.updater` dalla config quando l'istanza non
ha una chiave pubblica per gli aggiornamenti. Un plugin Tauri registrato senza la
propria configurazione **fa fallire l'avvio**, in silenzio. `main.rs` registra
l'updater solo se `UPDATER_PUBLIC_KEY` è presente a compile time — e la CI la
passa anche allo step di build, non solo a prepare. Il caso «chiave presente,
endpoint no» non compila nemmeno: la build si ferma con scritto cosa manca.

## Prima build: cosa verificare

Alla prima build vanno confermate tre cose, tutte nel giro di una compilazione:

1. la finestra apre davvero l'URL remota e la User-Agent contiene
   `ElefixDesktop/<versione>`;
2. i comandi del ponte rispondono dalla pagina remota («Scarica PDF» apre il
   salva-con-nome): è ciò che la capability `remote.urls` autorizza;
3. l'updater legge `update.json` e propone l'aggiornamento da una versione
   precedente — si installa la N, si pubblica la N+1 da ELEFIX, e l'app arriva
   alla N+1 da sola.

Senza compilare, il guscio si prova con il **guscio emulato** di ELEFIX Desktop
(PIG §34.2): UA `ElefixDesktop/dev` e ponte identico, `app` escluso.
