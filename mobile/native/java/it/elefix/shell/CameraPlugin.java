package it.elefix.shell;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.File;

/**
 * Scatto di una foto dalla fotocamera, per i punti del prodotto in cui allegare
 * un'immagine e' parte del lavoro (in GetInvolved oggi nessuna pagina la usa:
 * il plugin resta nel guscio generico).
 *
 * Perche' un plugin e non {@code <input capture>}: dentro una WebView il
 * comportamento del file chooser dipende dalla versione di Capacitor e
 * dall'ROM, e quando va storto degrada in silenzio nel selettore file. Qui il
 * flusso e' esplicito e osservabile dal web: {@code takePhoto()} risolve con
 * l'immagine in base64 oppure con uno {@code status} che dice **perche'** non
 * c'e' la foto.
 *
 * Il permesso e' chiesto **a ogni tentativo** finche' Android acconsente a
 * mostrare il dialogo: chi ha sbagliato a premere "Nega" riprova col tasto,
 * non deve andare nelle impostazioni. Quando Android smette di mostrarlo (due
 * rifiuti = negato definitivamente) il plugin lo dichiara con
 * {@code status: "permission_blocked"}, e solo allora il web offre
 * {@code openSettings()}: e' l'unica strada rimasta, non una scorciatoia presa
 * al primo no.
 *
 * L'immagine viene ridimensionata a {@link #MAX_EDGE_PX} px di lato lungo e
 * ricompressa in JPEG prima di attraversare il bridge: una foto piena da 12 MP
 * diventerebbe ~5 MB di base64 in un messaggio JS.
 *
 * Registrato a mano in MainActivity (plugin locale, non da node_modules): vedi
 * scripts/prepare-android.mjs, che copia questo file nel progetto generato,
 * aggiunge il permesso CAMERA e dichiara il FileProvider
 * {@code ${applicationId}.shellcamera} con cui l'immagine viene passata
 * all'app fotocamera (dall'API 24 un file:// e' vietato).
 */
@CapacitorPlugin(
    name = "ShellCamera",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = CameraPlugin.CAMERA_ALIAS)
    }
)
public class CameraPlugin extends Plugin {

    static final String CAMERA_ALIAS = "camera";

    private static final String PROVIDER_SUFFIX = ".shellcamera";
    private static final String CACHE_SUBDIR = "camera";
    private static final String PHOTO_NAME = "capture.jpg";
    /** Lato lungo massimo dell'immagine restituita al web. */
    private static final int MAX_EDGE_PX = 1600;
    private static final int JPEG_QUALITY = 82;

    /** File in cui l'app fotocamera scrive lo scatto del giro corrente. */
    private File pending;

    /**
     * True se questa build sa scattare foto. Serve al web per decidere se
     * mostrare il tasto fotocamera: sugli APK precedenti al plugin il metodo
     * non esiste e la chiamata fallisce, che a schermo sarebbe di nuovo un
     * tasto che "non fa niente".
     */
    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", true);
        call.resolve(ret);
    }

    /**
     * Scatta una foto. Risolve con:
     * <ul>
     *   <li>{@code {status: "ok", dataUrl, width, height}} — foto scattata;</li>
     *   <li>{@code {status: "cancelled"}} — l'utente e' uscito dalla
     *       fotocamera senza scattare (non e' un errore);</li>
     *   <li>{@code {status: "permission_denied"}} — permesso negato adesso, ma
     *       Android accetta ancora di richiederlo: il web puo' rilanciare;</li>
     *   <li>{@code {status: "permission_blocked"}} — negato definitivamente,
     *       l'unica strada e' {@code openSettings()}.</li>
     * </ul>
     * Rejects solo sugli errori veri (nessuna app fotocamera, scrittura fallita).
     */
    @PluginMethod
    public void takePhoto(PluginCall call) {
        if (hasCameraPermission()) {
            launchCamera(call);
            return;
        }
        // Chiesto a ogni tentativo: e' il caso "ho sbagliato a premere Nega".
        requestPermissionForAlias(CAMERA_ALIAS, call, "cameraPermissionResult");
    }

    @PermissionCallback
    private void cameraPermissionResult(PluginCall call) {
        if (hasCameraPermission()) {
            launchCamera(call);
            return;
        }
        // Android non mostra piu' il dialogo (due rifiuti, o policy del
        // dispositivo): distinguerlo dal semplice "no di adesso" e' cio' che
        // permette al web di NON mandare in impostazioni chi puo' ancora
        // riprovare col tasto.
        boolean canAskAgain = ActivityCompat.shouldShowRequestPermissionRationale(
            getActivity(), Manifest.permission.CAMERA
        );
        resolveStatus(call, canAskAgain ? "permission_denied" : "permission_blocked");
    }

    /** Apre la scheda di sistema dell'app, dove riattivare la fotocamera. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:" + getContext().getPackageName())
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (RuntimeException e) {
            // Copre anche ActivityNotFoundException (nessuna app Impostazioni):
            // essendo una sua sottoclasse non puo' comparire accanto a
            // RuntimeException nello stesso multi-catch (JLS 14.20, PIG
            // §26.14-quinquies punto 4) — non compilerebbe.
            call.reject("Impossibile aprire le impostazioni dell'app.");
            return;
        }
        call.resolve();
    }

    private boolean hasCameraPermission() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA)
            == PackageManager.PERMISSION_GRANTED;
    }

    private void launchCamera(PluginCall call) {
        File dir = new File(getContext().getCacheDir(), CACHE_SUBDIR);
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("Impossibile preparare la cartella per la foto.");
            return;
        }
        pending = new File(dir, PHOTO_NAME);
        Uri target;
        try {
            target = FileProvider.getUriForFile(
                getContext(), getContext().getPackageName() + PROVIDER_SUFFIX, pending
            );
        } catch (IllegalArgumentException e) {
            call.reject("Configurazione della fotocamera non valida.");
            return;
        }
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        intent.putExtra(MediaStore.EXTRA_OUTPUT, target);
        // L'app fotocamera e' un altro processo: senza questo flag non puo'
        // scrivere nel content:// che le passiamo.
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        // Niente `resolveActivity()` come guardia: dall'API 30 la visibilita'
        // dei pacchetti e' filtrata e restituirebbe null anche con una
        // fotocamera installata (servirebbe un blocco <queries> nel manifest).
        // Lanciare l'intent implicito funziona comunque: l'assenza di
        // un'app la scopriamo dall'eccezione.
        try {
            startActivityForResult(call, intent, "photoResult");
        } catch (ActivityNotFoundException e) {
            call.reject("Nessuna app fotocamera disponibile su questo dispositivo.");
        }
    }

    @ActivityCallback
    private void photoResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        if (result.getResultCode() != Activity.RESULT_OK) {
            cleanup();
            resolveStatus(call, "cancelled");
            return;
        }
        if (pending == null || !pending.exists() || pending.length() == 0) {
            cleanup();
            call.reject("La foto non e' stata salvata.");
            return;
        }
        try {
            Bitmap bitmap = decodeScaled(pending, MAX_EDGE_PX);
            if (bitmap == null) {
                call.reject("Immagine non leggibile.");
                return;
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
            String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            JSObject ret = new JSObject();
            ret.put("status", "ok");
            ret.put("dataUrl", "data:image/jpeg;base64," + base64);
            ret.put("width", bitmap.getWidth());
            ret.put("height", bitmap.getHeight());
            bitmap.recycle();
            call.resolve(ret);
        } catch (OutOfMemoryError | RuntimeException e) {
            call.reject("Impossibile elaborare la foto.");
        } finally {
            cleanup();
        }
    }

    /**
     * Decodifica il JPEG gia' rimpicciolito: {@code inSampleSize} dimezza in
     * fase di lettura, cosi' la bitmap piena (che su una 12 MP sono ~48 MB) non
     * viene mai allocata.
     */
    private Bitmap decodeScaled(File file, int maxEdge) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getAbsolutePath(), bounds);
        int longest = Math.max(bounds.outWidth, bounds.outHeight);
        int sample = 1;
        while (longest / sample > maxEdge * 2) {
            sample *= 2;
        }
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap decoded = BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
        if (decoded == null) {
            return null;
        }
        int edge = Math.max(decoded.getWidth(), decoded.getHeight());
        if (edge <= maxEdge) {
            return decoded;
        }
        float ratio = (float) maxEdge / (float) edge;
        Bitmap scaled = Bitmap.createScaledBitmap(
            decoded, Math.round(decoded.getWidth() * ratio), Math.round(decoded.getHeight() * ratio), true
        );
        if (scaled != decoded) {
            decoded.recycle();
        }
        return scaled;
    }

    private void resolveStatus(PluginCall call, String status) {
        JSObject ret = new JSObject();
        ret.put("status", status);
        call.resolve(ret);
    }

    /** Lo scatto vive solo il tempo di attraversare il bridge. */
    private void cleanup() {
        if (pending != null && pending.exists()) {
            //noinspection ResultOfMethodCallIgnored
            pending.delete();
        }
        pending = null;
    }
}
