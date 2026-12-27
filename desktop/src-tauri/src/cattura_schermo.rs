//! Cattura dei pixel della pagina, per il widget di segnalazione ELEFIX.
//!
//! Perche' esiste. In WebView2 `navigator.mediaDevices.getDisplayMedia` c'e' ma
//! viene **sempre** rigettata: l'embedder non ha un selettore di superficie da
//! mostrare. Il widget ELEFIX lo sa e ripiega su un render della pagina, che e'
//! fedele quasi sempre ma non puo' recuperare cio' che nel DOM non c'e' —
//! contenuto di `<canvas>`/WebGL (mappe, grafici), iframe, immagini
//! cross-origin senza CORS. Con questo comando il widget ottiene i pixel veri.
//! Contratto: guida ELEFIX §6.6.
//!
//! Si usa `ICoreWebView2::CapturePreview`, che cattura **cio' che la WebView sta
//! mostrando** e lo scrive gia' codificato in PNG dentro un `IStream`. Tre
//! conseguenze, tutte volute:
//!
//! 1. nell'immagine non entrano ne' la barra del titolo ne' le finestre di
//!    altre applicazioni che stanno sopra la nostra — che con una cattura dello
//!    schermo finirebbero dentro un ticket, ed e' esattamente il genere di cosa
//!    che non deve succedere per sbaglio;
//! 2. nessuna dipendenza nuova e nessun encoder da aggiungere: `webview2-com` e
//!    `windows` sono gia' nel grafo perche' li usa tauri. Vanno pero'
//!    dichiarati alle **stesse** versioni (0.38 e 0.61): con una versione
//!    diversa il controller restituito da `with_webview` e quello atteso qui
//!    diventano due tipi distinti, e il codice non compila piu';
//! 3. il lavoro COM sta sul thread della UI, dove `with_webview` ci dispatcha.
//!
//! Il comando **deve** restare `async`. Un comando sincrono gira sul thread
//! principale, che e' lo stesso che deve pompare la coda messaggi per far
//! arrivare il callback di WebView2: aspettare li' il risultato bloccherebbe
//! l'applicazione fino al timeout, ogni volta.

use std::sync::mpsc;
use std::time::Duration;

/// Oltre questo tempo si rinuncia. Il widget scende al proprio render, che e'
/// istantaneo: meglio un render che un utente fermo su "Cattura in corso…".
const TIMEOUT: Duration = Duration::from_secs(10);

/// Cattura la pagina e la restituisce come data URL PNG.
#[cfg(windows)]
pub fn cattura(finestra: tauri::WebviewWindow) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
    finestra
        .with_webview(move |webview| {
            // Sul thread della UI: da qui in poi si puo' parlare con WebView2.
            let tx_errore = tx.clone();
            if let Err(errore) = unsafe { avvia_cattura(&webview, tx) } {
                // Il callback non arrivera' mai: il fallimento va segnalato a
                // mano, altrimenti il comando aspetta il timeout per niente.
                let _ = tx_errore.send(Err(errore));
            }
        })
        .map_err(|e| e.to_string())?;

    let byte = rx
        .recv_timeout(TIMEOUT)
        .map_err(|_| "la cattura non ha risposto".to_string())??;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(byte)))
}

#[cfg(not(windows))]
pub fn cattura(_finestra: tauri::WebviewWindow) -> Result<String, String> {
    // Il guscio si compila solo per Windows; il ramo esiste perche' un
    // `cargo check` su un'altra piattaforma resti utile.
    Err("cattura disponibile solo su Windows".to_string())
}

#[cfg(windows)]
unsafe fn avvia_cattura(
    webview: &tauri::webview::PlatformWebview,
    tx: mpsc::Sender<Result<Vec<u8>, String>>,
) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use webview2_com::CapturePreviewCompletedHandler;
    use windows::Win32::UI::Shell::SHCreateMemStream;

    let core = webview
        .controller()
        .CoreWebView2()
        .map_err(|e| e.to_string())?;

    // Lo stream vive in memoria: la cattura non tocca il disco.
    let stream = SHCreateMemStream(None).ok_or_else(|| "stream di memoria non creato".to_string())?;
    let stream_callback = stream.clone();

    let handler = CapturePreviewCompletedHandler::create(Box::new(move |esito| {
        let risultato = esito
            .map_err(|e: windows::core::Error| e.to_string())
            .and_then(|()| unsafe { leggi_stream(&stream_callback) });
        let _ = tx.send(risultato);
        Ok(())
    }));

    core.CapturePreview(
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
        &stream,
        &handler,
    )
    .map_err(|e| e.to_string())
}

/// Legge tutto lo stream dall'inizio. `STATFLAG_NONAME` evita che `Stat`
/// allochi il nome dello stream, che nessuno leggerebbe e che andrebbe
/// liberato a mano.
#[cfg(windows)]
unsafe fn leggi_stream(stream: &windows::Win32::System::Com::IStream) -> Result<Vec<u8>, String> {
    use windows::Win32::System::Com::{STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};

    let mut stato = STATSTG::default();
    stream
        .Stat(&mut stato, STATFLAG_NONAME)
        .map_err(|e| e.to_string())?;
    let dimensione = stato.cbSize as usize;
    if dimensione == 0 {
        return Err("cattura vuota".to_string());
    }

    stream
        .Seek(0, STREAM_SEEK_SET, None)
        .map_err(|e| e.to_string())?;

    let mut buffer = vec![0u8; dimensione];
    let mut letti: u32 = 0;
    stream
        .Read(
            buffer.as_mut_ptr() as *mut core::ffi::c_void,
            dimensione as u32,
            Some(&mut letti),
        )
        .ok()
        .map_err(|e| e.to_string())?;
    buffer.truncate(letti as usize);
    Ok(buffer)
}
