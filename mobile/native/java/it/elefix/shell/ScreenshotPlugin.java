package it.elefix.shell;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Rect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;

/**
 * Cattura dello schermo per il widget di segnalazione ELEFIX.
 *
 * Perche' esiste: dentro una WebView {@code getDisplayMedia} **non esiste**, e
 * il widget ELEFIX — che e' il canale con cui gli utenti segnalano i problemi —
 * ripiega su un render della pagina. Il render e' fedele nella stragrande
 * maggioranza dei casi ma non puo' recuperare cio' che non e' nel DOM:
 * contenuto di {@code <canvas>}/WebGL (mappe, grafici), iframe, immagini
 * cross-origin senza CORS. Con questo ponte il widget ottiene invece i pixel
 * veri. Contratto: guida ELEFIX §6.6.
 *
 * Il widget lo cerca con {@code Capacitor.Plugins.ShellScreenshot.capture()} e
 * **non si aspetta che esista**: su un APK compilato prima di questo plugin
 * scende al render senza accorgersene, quindi non c'e' nessun tasto da
 * nascondere (regola 7 della §26.14-quinquies, caso "la funzione ha un
 * ripiego"). Nessun permesso: si catturano i pixel della **propria** finestra,
 * non lo schermo del dispositivo — niente MediaProjection, niente dialogo di
 * sistema, e quello che c'e' sopra l'app (notifiche, altre app) non entra
 * nell'immagine.
 *
 * Due dettagli non ovvi, ed e' quello che distingue una cattura da un
 * rettangolo nero:
 * <ol>
 *   <li>{@code View.draw(Canvas)} su una WebView accelerata in hardware
 *       restituisce spesso **nero**: il contenuto vive in una Surface che il
 *       canvas software non vede. Dall'API 26 la strada giusta e'
 *       {@link PixelCopy}, che legge i pixel davvero presentati.</li>
 *   <li>Si copia il rettangolo della **WebView dentro la finestra**, non tutta
 *       la finestra: cosi' la barra di stato e la navigation bar restano fuori
 *       e l'immagine e' esattamente la pagina.</li>
 * </ol>
 *
 * Sotto l'API 26 (Capacitor 6 compila per {@code minSdk 22}) resta il disegno
 * su canvas: su quei telefoni e' l'unica strada, e quando produce nero il
 * widget ha comunque il proprio render.
 *
 * Registrato a mano in MainActivity come gli altri plugin locali: vedi
 * scripts/prepare-android.mjs.
 */
@CapacitorPlugin(name = "ShellScreenshot")
public class ScreenshotPlugin extends Plugin {

    /** Lato lungo massimo dell'immagine restituita al web. */
    private static final int MAX_EDGE_PX = 1600;

    /**
     * Oltre questa soglia di base64 si passa al JPEG. Il widget tiene il
     * proprio payload sotto 1,2 MB di data URL e ricomprime quello che sfora:
     * consegnare gia' qualcosa di ragionevole evita un giro di ricompressione
     * su canvas, che su un telefono lento si sente.
     */
    private static final int MAX_PNG_BASE64 = 900_000;
    private static final int JPEG_QUALITY = 85;

    /**
     * True se questa build sa catturare. Il widget non lo chiama (gli basta
     * che {@code capture()} risponda), ma serve al prodotto che volesse
     * mostrare un proprio tasto "allega schermata".
     */
    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        call.resolve(ret);
    }

    /**
     * Cattura la WebView. Risolve con
     * {@code {status: "ok", dataUrl, width, height}} oppure con
     * {@code {status: "unavailable"}} quando la cattura non e' possibile
     * (finestra non ancora disegnata, PixelCopy fallito, memoria insufficiente).
     *
     * Non fallisce mai con un reject: per il widget "niente immagine" non e' un
     * errore da mostrare, e' il segnale di scendere al gradino successivo.
     */
    @PluginMethod
    public void capture(final PluginCall call) {
        final View webView = getBridge().getWebView();
        final Window window = getActivity() != null ? getActivity().getWindow() : null;
        if (webView == null || window == null) {
            resolveUnavailable(call);
            return;
        }
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    catturaSuUiThread(call, webView, window);
                } catch (OutOfMemoryError | RuntimeException e) {
                    resolveUnavailable(call);
                }
            }
        });
    }

    private void catturaSuUiThread(final PluginCall call, View webView, Window window) {
        final int larghezza = webView.getWidth();
        final int altezza = webView.getHeight();
        if (larghezza <= 0 || altezza <= 0) {
            resolveUnavailable(call);
            return;
        }
        final Bitmap bitmap = Bitmap.createBitmap(larghezza, altezza, Bitmap.Config.ARGB_8888);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Rettangolo della WebView nelle coordinate della finestra: senza,
            // si copierebbe l'angolo in alto a sinistra della finestra, cioe'
            // la barra di stato piu' la pagina traslata.
            int[] posizione = new int[2];
            webView.getLocationInWindow(posizione);
            Rect sorgente = new Rect(
                posizione[0], posizione[1], posizione[0] + larghezza, posizione[1] + altezza
            );
            PixelCopy.request(
                window,
                sorgente,
                bitmap,
                new PixelCopy.OnPixelCopyFinishedListener() {
                    @Override
                    public void onPixelCopyFinished(int esito) {
                        if (esito != PixelCopy.SUCCESS) {
                            bitmap.recycle();
                            resolveUnavailable(call);
                            return;
                        }
                        consegna(call, bitmap);
                    }
                },
                new Handler(Looper.getMainLooper())
            );
            return;
        }

        // API 22-25: niente PixelCopy. Il disegno su canvas puo' uscire nero su
        // una WebView accelerata, ma e' tutto cio' che il sistema concede.
        Canvas canvas = new Canvas(bitmap);
        webView.draw(canvas);
        consegna(call, bitmap);
    }

    /** Ridimensiona, codifica e risolve la chiamata. Ricicla sempre la bitmap. */
    private void consegna(PluginCall call, Bitmap originale) {
        Bitmap ridotta = null;
        try {
            ridotta = riduci(originale, MAX_EDGE_PX);
            String dataUrl = codifica(ridotta);
            if (dataUrl == null) {
                resolveUnavailable(call);
                return;
            }
            JSObject ret = new JSObject();
            ret.put("status", "ok");
            ret.put("dataUrl", dataUrl);
            ret.put("width", ridotta.getWidth());
            ret.put("height", ridotta.getHeight());
            call.resolve(ret);
        } catch (OutOfMemoryError | RuntimeException e) {
            resolveUnavailable(call);
        } finally {
            if (ridotta != null && ridotta != originale) {
                ridotta.recycle();
            }
            originale.recycle();
        }
    }

    /**
     * PNG finche' il risultato e' ragionevole (su una UI il testo resta
     * nitido), JPEG quando il PNG e' troppo grande — uno schermo pieno di foto
     * in PNG sono megabyte di base64 dentro un messaggio JS.
     */
    private String codifica(Bitmap bitmap) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) {
            String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            if (base64.length() <= MAX_PNG_BASE64) {
                return "data:image/png;base64," + base64;
            }
        }
        out.reset();
        if (!bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) {
            return null;
        }
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    /** Scala la bitmap sotto {@code maxEdge} di lato lungo, o la restituisce
     * com'e' se ci sta gia'. */
    private Bitmap riduci(Bitmap bitmap, int maxEdge) {
        int lato = Math.max(bitmap.getWidth(), bitmap.getHeight());
        if (lato <= maxEdge) {
            return bitmap;
        }
        float rapporto = (float) maxEdge / (float) lato;
        return Bitmap.createScaledBitmap(
            bitmap,
            Math.max(1, Math.round(bitmap.getWidth() * rapporto)),
            Math.max(1, Math.round(bitmap.getHeight() * rapporto)),
            true
        );
    }

    private void resolveUnavailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("status", "unavailable");
        call.resolve(ret);
    }
}
