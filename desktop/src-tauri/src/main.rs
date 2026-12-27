// Guscio desktop ELEFIX — generico e product-agnostic.
//
// Non contiene codice di prodotto: apre una finestra sul sito hostato
// dell'istanza (`SITE_URL`) e aggiunge le cose che una pagina web non può fare
// da sola su un PC — notifiche di sistema, apertura di link nel browser vero,
// salvataggio di un file su disco, stampa da una finestra dedicata e l'avvio
// automatico all'accensione del PC.
//
// Il ponte verso il web è iniettato come script a ogni caricamento
// (`window.ElefixDesktop`): il frontend del prodotto non importa nessun
// pacchetto e resta funzionante nel browser, dove l'oggetto semplicemente non
// esiste. È la stessa scelta fatta per il ponte push dell'app Android (guida
// ELEFIX §26.5-bis). Contratto: PIG §31.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use tauri::Manager;
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_notification::NotificationExt;

mod cattura_schermo;

/// Chiave pubblica dell'updater, letta **a compile time** dalla stessa
/// variabile che legge `scripts/prepare-windows.mjs`.
///
/// Le due cose devono restare d'accordo: lo script **cancella**
/// `plugins.updater` da `tauri.conf.json` quando la chiave non c'è, e un plugin
/// Tauri registrato senza la propria configurazione non riesce a deserializzarla
/// e fa fallire l'avvio dell'applicazione. Con `windows_subsystem = "windows"`
/// quel fallimento non ha né finestra né console: si installa, si clicca
/// l'icona, e non succede niente. È esattamente il bug che questa costante
/// esiste per non far ripetere.
///
/// `build.rs` dichiara `rerun-if-env-changed` su questa variabile, altrimenti
/// una build incrementale terrebbe il valore di quella precedente.
const UPDATER_PUBLIC_KEY: Option<&str> = option_env!("UPDATER_PUBLIC_KEY");

fn updater_configurato() -> bool {
    matches!(UPDATER_PUBLIC_KEY, Some(chiave) if !chiave.trim().is_empty())
}

/// Ultimo atto di un avvio fallito: lasciare una traccia leggibile.
///
/// Un guscio senza console non può permettersi di morire in silenzio: chi è
/// alla scrivania vede solo un'icona che non fa nulla, e da lì non si
/// diagnostica niente. Il file è la prima cosa da guardare quando l'app non
/// parte (`%LOCALAPPDATA%\ELEFIX\avvio-fallito.log`).
fn segnala_errore_avvio(messaggio: &str) {
    eprintln!("{messaggio}");
    let Some(base) = std::env::var_os("LOCALAPPDATA") else {
        return;
    };
    let cartella = std::path::Path::new(&base).join("ELEFIX");
    if std::fs::create_dir_all(&cartella).is_err() {
        return;
    }
    let _ = std::fs::write(cartella.join("avvio-fallito.log"), messaggio);
}

/// Ogni quanto si torna a chiedere a ELEFIX se esiste una build piu' recente.
///
/// Il controllo al lancio non basta: il PC dell'ufficio resta acceso per
/// giorni di fila, e un'app che guarda solo all'avvio resterebbe ferma tutto
/// quel tempo. Un'ora e' il compromesso fra "arriva presto" e "non martella
/// l'endpoint" — il manifest e' servito `no-store`, quindi ogni giro e' una
/// richiesta vera fino a ELEFIX.
const INTERVALLO_AGGIORNAMENTO: Duration = Duration::from_secs(60 * 60);

/// Tiene aggiornato il guscio, da solo, per tutta la vita del processo.
///
/// Vive in un thread suo e non in `setup()`: il primo controllo parte insieme
/// al caricamento del sito, e se la rete e' lenta non ritarda la comparsa della
/// finestra di un millisecondo.
///
/// **Il contenuto del prodotto non passa di qui.** Registro, commesse,
/// consuntivi e tutto il resto arrivano dall'istanza a ogni caricamento: questo
/// aggiorna solo il guscio, cioe' il ponte nativo e l'icona. Serve di rado, e
/// proprio per questo non puo' dipendere da qualcuno che si ricordi di
/// reinstallarlo.
fn avvia_aggiornamenti(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        if let Err(errore) = tauri::async_runtime::block_on(aggiorna_se_disponibile(&app)) {
            // Un controllo fallito non e' un evento da mostrare: il PC puo'
            // essere offline, ELEFIX puo' essere in deploy. Si riprova al giro
            // dopo, senza disturbare chi sta lavorando.
            eprintln!("Controllo aggiornamenti fallito: {errore}");
        }
        std::thread::sleep(INTERVALLO_AGGIORNAMENTO);
    });
}

/// Un giro di controllo: se c'e' una versione piu' recente la installa e riavvia.
///
/// `unreachable_code` e' messo a tacere sulla funzione intera e non sull'ultima
/// riga: `restart()` non ritorna, quindi `Ok(())` e' irraggiungibile, ma un
/// attributo su un'espressione di coda e' ancora sintassi instabile in Rust.
#[allow(unreachable_code)]
async fn aggiorna_se_disponibile(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use tauri_plugin_updater::UpdaterExt;

    // `check()` confronta la versione del manifest con quella compilata dentro
    // questo eseguibile e ritorna `None` quando non c'e' niente di piu' recente.
    // Ci rientra anche il `204` con cui ELEFIX risponde ad addon disattivato:
    // in quel caso non si propone nessun aggiornamento e ci pensa il gate lato
    // web a bloccare l'app.
    let Some(aggiornamento) = app.updater()?.check().await? else {
        return Ok(());
    };

    // La finestra sta per sparire e tornare: chi sta lavorando deve sapere
    // perche', altrimenti sembra che l'app sia andata in crash da sola.
    let _ = app
        .notification()
        .builder()
        .title("Aggiornamento in corso")
        .body(format!(
            "Installo la versione {} e riavvio l'app.",
            aggiornamento.version
        ))
        .show();

    aggiornamento.download_and_install(|_, _| {}, || {}).await?;

    // Su Windows l'installer NSIS chiude l'app da se'; `restart()` copre il caso
    // in cui non lo faccia, perche' restare sulla versione vecchia dopo aver
    // installato la nuova e' il peggiore dei due esiti: nessuno se ne accorge.
    app.restart();
    Ok(())
}

/// Notifica di sistema. Il web la usa per avvisare di un incarico pubblicato o
/// di una firma completata mentre l'app è in secondo piano.
#[tauri::command]
fn elefix_notify(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| e.to_string())
}

/// Apre una URL nel browser di sistema. Senza questo, un link esterno
/// rimpiazzerebbe la finestra dell'app e chi lavora si troverebbe fuori dal
/// gestionale senza un modo ovvio per tornare indietro.
#[tauri::command]
fn elefix_open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Stampa un documento **senza uscire dall'app**.
///
/// Apre l'URL in una finestra WebView2 del guscio: il documento chiama
/// `window.print()` da se' (di norma con un `?auto=1` che il prodotto aggiunge
/// all'URL) e compare il dialogo di stampa di Windows; a stampa finita
/// (`afterprint`) la finestra si chiude da sola. Niente `--kiosk-printing`:
/// stamperebbe con le impostazioni predefinite del driver senza mostrarle, e
/// GetInvolved non ha un formato da imporre — i suoi documenti sono PDF A4.
///
/// **Perche' una finestra nuova e non quella principale**: la stampa deve
/// partire da un documento di primo livello, e la principale ospita
/// l'applicazione. E' lo stesso disegno del plugin di stampa Android.
///
/// **Perche' `async`, e non e' un dettaglio**: un comando sincrono gira sul
/// thread principale, e su Windows creare una finestra da li' **blocca**
/// (`tauri::webview::WebviewWindowBuilder`, «Known issues»: *deadlocks when
/// used in a synchronous command*). Il sintomo: la finestra «Stampa» compare
/// ma resta su `about:blank`, e la promise di `print` non si risolve mai.
///
/// **Perche' la finestra e' visibile**: il dialogo di stampa appartiene a
/// questa finestra. Nascosta, sarebbe invisibile e la stampa non partirebbe in
/// silenzio — il peggiore degli esiti.
#[tauri::command]
async fn elefix_print(app: tauri::AppHandle, url: String) -> Result<(), String> {
    // L'URL deve arrivare **assoluta**: qui non c'e' nessuna pagina base contro
    // cui risolvere un percorso (PIG §31.5).
    let indirizzo: tauri::Url = url
        .parse()
        .map_err(|_| format!("URL di stampa non valida: {url}"))?;

    // Etichetta unica: due stampe di fila non devono collidere, e la finestra
    // precedente potrebbe non essersi ancora chiusa. Deve corrispondere al
    // pattern `stampa-*` della capability, che concede `core:window:allow-close`.
    let etichetta = format!(
        "stampa-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );

    tauri::WebviewWindowBuilder::new(&app, etichetta, tauri::WebviewUrl::External(indirizzo))
        .title("Stampa")
        .inner_size(760.0, 900.0)
        .center()
        // Chiusura a stampa finita: la pagina ci prova gia' da se' con
        // `window.close()`, ma quello vale solo per le finestre aperte da script
        // e WebView2 puo' ignorarlo. Qui passa dal comando del guscio.
        .initialization_script(
            r#"window.addEventListener("afterprint", function () {
                 setTimeout(function () {
                   try { window.__TAURI__.window.getCurrentWindow().close(); } catch (e) {}
                 }, 400);
               });"#,
        )
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Salva un file scelto dall'utente. In WebView2 un `<a download>` o un Blob
/// scaricato da JS non producono nulla di visibile: il tasto "Scarica PDF"
/// sembra rotto. Questo comando è la via che funziona (stesso problema e stessa
/// soluzione dell'app Android, guida ELEFIX §26.14-bis).
#[tauri::command]
async fn elefix_save_file(
    app: tauri::AppHandle,
    name: String,
    data: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;

    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let percorso = app
        .dialog()
        .file()
        .set_file_name(&name)
        .blocking_save_file();

    match percorso {
        Some(p) => {
            let path = p.into_path().map_err(|e| e.to_string())?;
            std::fs::write(path, bytes).map_err(|e| e.to_string())?;
            Ok(true)
        }
        // L'utente ha annullato: non è un errore, è una scelta.
        None => Ok(false),
    }
}

// ---------------------------------------------------------------------------
// Avvio automatico all'accensione del PC (PIG §31.5)
// ---------------------------------------------------------------------------
//
// Su Windows non esiste un permesso di sistema da chiedere: un'app si mette in
// avvio scrivendo il proprio percorso in `HKCU\...\CurrentVersion\Run`, e
// Windows non mostra nessuna finestra. Il consenso e' l'interruttore che
// l'utente tocca nel Profilo; da li' in poi l'app compare in Impostazioni →
// App → Avvio (e in Gestione attivita'), dove resta disattivabile anche senza
// passare da qui. E' per-utente come l'installazione (`installMode:
// currentUser`), senza diritti di amministratore, e sopravvive
// all'aggiornamento automatico perche' il percorso dell'eseguibile non cambia.
//
// Lo stato non si salva nel guscio ne' nel web: si chiede al sistema ogni
// volta, cosi' l'interruttore riflette cio' che Windows fara' davvero.

/// Dice se l'app e' registrata per partire all'accesso a Windows.
#[tauri::command]
fn elefix_autostart_is_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

/// Registra l'app fra quelle che partono all'accesso a Windows.
#[tauri::command]
fn elefix_autostart_enable(app: tauri::AppHandle) -> Result<(), String> {
    app.autolaunch().enable().map_err(|e| e.to_string())
}

/// Toglie l'app dall'avvio automatico.
#[tauri::command]
fn elefix_autostart_disable(app: tauri::AppHandle) -> Result<(), String> {
    app.autolaunch().disable().map_err(|e| e.to_string())
}

/// Cattura la pagina e la restituisce come data URL PNG, per il widget di
/// segnalazione ELEFIX (guida §6.6). Senza questo comando il widget ripiega su
/// un render del DOM, che non vede `<canvas>`, iframe e immagini cross-origin.
///
/// `async` non e' un dettaglio di stile: vedi la testa di `cattura_schermo.rs`.
#[tauri::command]
async fn elefix_screenshot(finestra: tauri::WebviewWindow) -> Result<String, String> {
    // Su un thread di lavoro: `cattura` aspetta il callback di WebView2, e il
    // thread principale deve restare libero di consegnarlo.
    tauri::async_runtime::spawn_blocking(move || cattura_schermo::cattura(finestra))
        .await
        .map_err(|e| e.to_string())?
}

/// Il ponte `window.ElefixDesktop`, come script da eseguire nella pagina.
///
/// La versione installata viaggia anche nella User-Agent (`ElefixDesktop/<v>`,
/// impostata in tauri.conf.json): il ponte la ripete qui perche' il web possa
/// leggerla senza parsare la UA. Nessun campo `app`: quello esiste SOLO nel
/// ponte di ELEFIX Desktop (l'app della piattaforma), ed e' cio' che il web
/// usa per distinguere i due (PIG §31.4).
fn script_ponte(versione: &str) -> String {
    format!(
        r#"
        window.ElefixDesktop = {{
          version: "{versione}",
          notify(title, body) {{
            return window.__TAURI__.core.invoke("elefix_notify", {{ title, body }});
          }},
          openExternal(url) {{
            return window.__TAURI__.core.invoke("elefix_open_external", {{ url }});
          }},
          print(url) {{
            return window.__TAURI__.core.invoke("elefix_print", {{ url }});
          }},
          // Cattura della pagina per il widget di segnalazione ELEFIX. Il
          // widget la cerca con feature detection e, se manca, usa il proprio
          // render: un guscio precedente non deve rompersi.
          screenshot() {{
            return window.__TAURI__.core.invoke("elefix_screenshot");
          }},
          async saveFile(name, blob) {{
            const buf = await blob.arrayBuffer();
            let bin = "";
            const bytes = new Uint8Array(buf);
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            return window.__TAURI__.core.invoke("elefix_save_file", {{
              name, data: btoa(bin),
            }});
          }},
          // Avvio automatico all'accensione del PC. Oggetto opzionale nel
          // contratto (PIG §31.5): un guscio precedente non ce l'ha, e il web
          // mostra l'interruttore solo se lo trova.
          autostart: {{
            isEnabled() {{
              return window.__TAURI__.core.invoke("elefix_autostart_is_enabled");
            }},
            enable() {{
              return window.__TAURI__.core.invoke("elefix_autostart_enable");
            }},
            disable() {{
              return window.__TAURI__.core.invoke("elefix_autostart_disable");
            }},
          }},
        }};
        "#
    )
}

fn main() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Nessun argomento extra all'avvio automatico: l'app parte come da
        // icona, con la finestra sul registro. `MacosLauncher` e' obbligatorio
        // nella firma ma su Windows non conta nulla.
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None));

    // L'updater si registra SOLO se la sua configurazione esiste davvero: senza
    // la chiave pubblica, `prepare-windows.mjs` toglie `plugins.updater` dalla
    // config, e registrare il plugin lo stesso fa fallire l'avvio. Vedi il
    // commento su `UPDATER_PUBLIC_KEY`.
    if updater_configurato() {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let esito = builder
        .invoke_handler(tauri::generate_handler![
            elefix_notify,
            elefix_open_external,
            elefix_save_file,
            elefix_print,
            elefix_screenshot,
            elefix_autostart_is_enabled,
            elefix_autostart_enable,
            elefix_autostart_disable
        ])
        // Il ponte si inietta a OGNI caricamento della finestra principale, non
        // una volta sola all'avvio. Un `eval` all'avvio vive quanto il documento
        // che lo ha ricevuto: al primo ricaricamento — F5, un redirect, la
        // pagina che torna dopo la rete — `window.ElefixDesktop` sparisce, il
        // web crede di essere nel browser, e salvataggio e stampa smettono di
        // funzionare senza dirlo. Si inietta sia all'inizio del caricamento
        // (prima degli script della pagina) sia alla fine (se il primo e'
        // arrivato troppo presto): l'assegnazione e' idempotente.
        .on_page_load(|webview, _carico| {
            if webview.label() != "main" {
                return;
            }
            let versione = webview.app_handle().package_info().version.to_string();
            // Best-effort: se l'iniezione fallisce l'app resta usabile, e il
            // web ricade sul comportamento da browser (nessun ponte).
            let _ = webview.eval(&script_ponte(&versione));
        })
        .setup(|app| {
            // Aggiornamento automatico, alla stessa condizione con cui il plugin
            // e' stato registrato: senza configurazione `app.updater()` non
            // esiste, e chiamarlo sarebbe un errore a ogni giro.
            if updater_configurato() {
                avvia_aggiornamenti(app.handle().clone());
            }
            Ok(())
        })
        .run(tauri::generate_context!());

    // Niente `expect`: un panic qui, sotto `windows_subsystem = "windows"`, non
    // stampa da nessuna parte e non apre nessuna finestra — l'utente vede solo
    // un'icona che non fa niente. L'errore va scritto su file, altrimenti la
    // diagnosi costa una build intera.
    if let Err(errore) = esito {
        segnala_errore_avvio(&format!("Avvio del guscio ELEFIX fallito: {errore}"));
        std::process::exit(1);
    }
}
