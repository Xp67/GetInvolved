package it.elefix.shell;

import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Download dei file dalla WebView (PDF di commesse, consuntivi e prospetti
 * compensi, copie dei certificati, foto degli scontrini, export CSV) e
 * apertura col visualizzatore di sistema.
 *
 * Perche' serve: una WebView Android **non e' un browser**. Non ha una barra
 * download, non sa mostrare i PDF e ignora i link con {@code target="_blank"}:
 * senza questo listener il tap su "Scarica PDF" non produce assolutamente
 * nulla — nessun errore, nessuna schermata.
 *
 * Come funziona: il plugin non espone metodi al web, si limita a installare un
 * {@link android.webkit.DownloadListener} sulla WebView al {@code load()}. Il
 * listener scatta quando la risposta arriva con
 * {@code Content-Disposition: attachment} — per questo il web aggiunge
 * {@code ?download=1} alle URL dei file quando gira dentro l'app (vedi
 * {@code frontend/src/lib/shell.ts} e {@code backend/apps/core/http.py}).
 *
 * Due dettagli non ovvi:
 * <ul>
 *   <li>{@link DownloadManager} e' un servizio di sistema, fuori dal processo
 *       dell'app: non eredita la sessione della WebView. Il cookie va copiato a
 *       mano nell'header, altrimenti il backend risponde con la pagina di
 *       login.</li>
 *   <li>Il file va nella cartella <b>privata</b> dell'app
 *       ({@code Android/data/&lt;pkg&gt;/files/Download}): la Download pubblica
 *       richiederebbe WRITE_EXTERNAL_STORAGE sotto Android 10, cioe' un
 *       permesso a runtime da chiedere all'utente per scaricare un PDF. A fine
 *       download il file viene aperto col visualizzatore di sistema passando un
 *       {@code content://} del FileProvider, che e' cio' che l'utente vuole
 *       davvero: vedere il documento.</li>
 * </ul>
 *
 * Registrato a mano in MainActivity: i plugin che non arrivano da node_modules
 * non vengono scoperti da soli. Lo fa scripts/prepare-android.mjs, che copia
 * questo file nel progetto generato, aggiunge la {@code registerPlugin} e
 * dichiara il FileProvider {@code ${applicationId}.shelldownloads}.
 */
@CapacitorPlugin(name = "ShellDownloads")
public class DownloadsPlugin extends Plugin {

    private static final String PROVIDER_SUFFIX = ".shelldownloads";

    /** Id dei download avviati da qui: gli altri non ci riguardano. */
    private final Set<Long> pending = Collections.synchronizedSet(new HashSet<>());
    private BroadcastReceiver completionReceiver;

    @Override
    public void load() {
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView == null) {
            return;
        }
        webView.setDownloadListener(
            (url, userAgent, contentDisposition, mimeType, contentLength) ->
                enqueue(url, userAgent, contentDisposition, mimeType)
        );
        completionReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                if (id >= 0 && pending.remove(id)) {
                    openDownloaded(id);
                }
            }
        };
        // Broadcast di sistema → dall'API 33 il flag di esportazione e'
        // obbligatorio (ContextCompat lo gestisce anche sulle versioni vecchie).
        ContextCompat.registerReceiver(
            getContext(),
            completionReceiver,
            new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
            ContextCompat.RECEIVER_EXPORTED
        );
    }

    @Override
    protected void handleOnDestroy() {
        if (completionReceiver != null) {
            try {
                getContext().unregisterReceiver(completionReceiver);
            } catch (IllegalArgumentException ignored) {
                // Gia' deregistrato: niente da fare.
            }
            completionReceiver = null;
        }
    }

    private void enqueue(String url, String userAgent, String contentDisposition, String mimeType) {
        // `data:`/`blob:` non sono scaricabili da DownloadManager (di norma non
        // arrivano: il prodotto serve i documenti da URL http del backend).
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            openExternally(url);
            return;
        }
        String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setMimeType(resolveMime(mimeType, fileName));
            if (userAgent != null && !userAgent.isEmpty()) {
                request.addRequestHeader("User-Agent", userAgent);
            }
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null && !cookie.isEmpty()) {
                request.addRequestHeader("Cookie", cookie);
            }
            request.setTitle(fileName);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, fileName);
            DownloadManager manager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
            if (manager == null) {
                toast("Download non disponibile su questo dispositivo.");
                return;
            }
            pending.add(manager.enqueue(request));
            // Il file arriva in background: senza un riscontro immediato il tap
            // sembrerebbe di nuovo non aver fatto nulla.
            toast("Scaricamento di " + fileName + "…");
        } catch (RuntimeException e) {
            // Es. DownloadManager disabilitato dall'utente: meglio tentare col
            // browser di sistema che restare muti.
            openExternally(url);
        }
    }

    /** A download finito: apre il file col visualizzatore di sistema. */
    private void openDownloaded(long id) {
        DownloadManager manager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) {
            return;
        }
        String localUri = null;
        String mime = null;
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(id))) {
            if (cursor != null && cursor.moveToFirst()) {
                int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                if (status != DownloadManager.STATUS_SUCCESSFUL) {
                    toast("Download non riuscito.");
                    return;
                }
                localUri = cursor.getString(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
                mime = cursor.getString(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_MEDIA_TYPE));
            }
        } catch (RuntimeException e) {
            return;
        }
        if (localUri == null) {
            return;
        }
        File file = new File(Uri.parse(localUri).getPath());
        try {
            // Dall'API 24 un file:// verso un'altra app solleva
            // FileUriExposedException: serve il content:// del FileProvider.
            Uri shared = FileProvider.getUriForFile(
                getContext(), getContext().getPackageName() + PROVIDER_SUFFIX, file
            );
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(shared, mime != null ? mime : "application/octet-stream");
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(view);
        } catch (ActivityNotFoundException e) {
            // Nessun lettore PDF installato: il file c'e' comunque, lo si trova
            // dalla notifica di sistema.
            toast("File scaricato: " + file.getName());
        } catch (RuntimeException e) {
            // Rete di sicurezza: FileProvider.getUriForFile alza
            // IllegalArgumentException se il file sta fuori dai path dichiarati
            // in shell_downloads_paths.xml. Non si elenca insieme a
            // RuntimeException perche' ne e' una sottoclasse, e il multi-catch
            // Java non ammette alternative in rapporto di ereditarieta'.
            toast("File scaricato: " + file.getName());
        }
    }

    /** MIME dichiarato dal server, con ripiego sull'estensione del file. */
    private String resolveMime(String mimeType, String fileName) {
        if (mimeType != null && !mimeType.isEmpty()) {
            return mimeType;
        }
        String ext = MimeTypeMap.getFileExtensionFromUrl(fileName);
        String guessed = ext == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return guessed != null ? guessed : "application/octet-stream";
    }

    /** Ultima spiaggia: gira l'URL al browser di sistema. */
    private void openExternally(String url) {
        if (url == null) {
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
        } catch (RuntimeException e) {
            // Copre ActivityNotFoundException (nessun browser installato) e
            // tutto il resto: essendo una sua sottoclasse non puo' comparire
            // accanto a RuntimeException nello stesso multi-catch.
            toast("Impossibile aprire il file.");
        }
    }

    private void toast(String message) {
        getActivity().runOnUiThread(() ->
            Toast.makeText(getContext(), message, Toast.LENGTH_SHORT).show()
        );
    }
}
